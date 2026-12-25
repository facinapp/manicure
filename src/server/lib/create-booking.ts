/**
 * Criação de agendamento — a regra de negócio central da manicure.
 *
 * Valida: nome, telefone com DDD, serviço, profissional, data e hora,
 * termo aceito. Resolve a cliente pelo telefone (cria quando não existe;
 * pelo link público nunca renomeia a ficha que já existe).
 * Agenda individual: a duração do serviço bloqueia a agenda da
 * profissional; horário que invade outro atendimento é recusado.
 * Resolve o pagamento nesta ordem: crédito de pacote válido -> avulso
 * (preço do serviço). Pelo link público é sempre avulso: o crédito do
 * pacote só é descontado pela dona no painel (`usarPacote`). Sinal via Pix conforme as configurações, na chave
 * Pix da própria manicure (sem chave, o agendamento segue com
 * sinal_status=isento). FACIN_PIX_* do Worker só vale para o tenant piloto.
 */
import { get, query, run } from "../db.ts";
import { digitsOnly, isValidDateBR, isValidTimeBR, isValidPhoneBR, minutesToTime } from "../../shared/format.ts";
import { nextBookingIdentifier } from "./identifiers.ts";
import { getSettings, pixDaLoja, nomeDaLoja, horarioDoDia, isFolga, type Settings } from "./settings.ts";
import { profissionalOcupada, profissionalFazServico } from "./bookings.ts";
import { calcularSinal } from "./retencao.ts";
import { buildPixPayload } from "../core/pix.ts";
import { avaliarPlano } from "./plg.ts";

export interface CreateBookingInput {
  tenant: string;
  nome: string;
  telefone: string;
  email?: string;
  servicoId: number;
  profissionalId: number;
  data: string;
  hora: string;
  observacoes?: string;
  termoAceito: boolean;
  origem?: string;
  /**
   * Pedido do link público. Quem digita o telefone pode não ser a dona
   * dele, então: a ficha de uma cliente que já existe não é renomeada e o
   * pacote dela não é gasto (a dona desconta no painel, `usarPacote`).
   */
  publico?: boolean;
  /**
   * Chamado depois de o pedido passar em todas as validações e logo antes
   * de gravar (o link público conta o limite aqui: erro de formulário ou
   * horário ocupado não pesam). Devolvendo um erro, nada é gravado.
   */
  antesDeGravar?: () => Promise<{ error: string; status: 429 } | null>;
}

export interface CreateBookingResult {
  ok: boolean;
  error?: string;
  bookingId?: number;
  identifier?: string;
  clienteId?: number;
  creditoOrigem?: string;
  total?: number;
  sinalValor?: number;
  sinalPix?: string;
  pixPayload?: string;
  status?: 403 | 409 | 429;
  marcaFacin?: boolean;
  marcaLinha?: string;
}

interface ServicoRow {
  id: number;
  name: string;
  duration: number;
  price: number;
}

interface ProfissionalRow {
  id: number;
  name: string;
  comissao_percent: number;
}

export function isPastDateTime(dateISO: string, timeHHMM: string, now: Date): boolean {
  const [y, m, d] = dateISO.split("-").map(Number);
  const [hh, mm] = timeHHMM.split(":").map(Number);
  const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
  return slot.getTime() < now.getTime();
}

/** Pacote válido da cliente com créditos (o mais antigo primeiro). */
async function pacoteComCredito(tenant: string, clienteId: number, hojeISO: string): Promise<{ id: number; creditos_restantes: number } | null> {
  const rows = await query<{ id: number; creditos_restantes: number }>(
    `SELECT id, creditos_restantes FROM pacotes_clientes
     WHERE tenant_id = ? AND cliente_id = ? AND creditos_restantes > 0 AND valido_ate >= ?
     ORDER BY comprado_em ASC, id ASC LIMIT 1`,
    [tenant, clienteId, hojeISO],
  );
  return rows[0] ?? null;
}

export async function createBooking(
  input: CreateBookingInput,
  env: Record<string, unknown>,
  now: Date = new Date(),
): Promise<CreateBookingResult> {
  const tenant = input.tenant;
  const nome = (input.nome ?? "").trim();
  const telefone = digitsOnly(input.telefone ?? "");
  if (nome.length < 2) return { ok: false, error: "Informe o nome completo." };
  if (!isValidPhoneBR(telefone)) return { ok: false, error: "Informe o telefone com DDD." };
  if (!input.termoAceito) return { ok: false, error: "É preciso aceitar o termo de responsabilidade." };
  if (!Number.isInteger(input.servicoId) || input.servicoId <= 0) return { ok: false, error: "Escolha o serviço." };
  if (!Number.isInteger(input.profissionalId) || input.profissionalId <= 0) return { ok: false, error: "Escolha a profissional." };
  if (!isValidDateBR(input.data)) return { ok: false, error: "Data inválida." };
  if (!isValidTimeBR(input.hora)) return { ok: false, error: "Hora inválida." };

  const servico = await get<ServicoRow>(
    "SELECT id, name, duration, price FROM servicos WHERE id = ? AND tenant_id = ?",
    [input.servicoId, tenant],
  );
  if (!servico) return { ok: false, error: "Serviço não encontrado." };
  const profissional = await get<ProfissionalRow>(
    "SELECT id, name, comissao_percent FROM profissionais WHERE id = ? AND tenant_id = ?",
    [input.profissionalId, tenant],
  );
  if (!profissional) return { ok: false, error: "Profissional não encontrada." };
  if (!(await profissionalFazServico(tenant, profissional.id, servico.id))) {
    return { ok: false, error: "Esta profissional não faz este serviço." };
  }

  const settings: Settings = await getSettings(tenant);
  const dia = horarioDoDia(settings, input.data);
  if (!dia) return { ok: false, error: "A manicure não abre neste dia." };
  if (input.hora < dia.inicio || input.hora >= dia.fim) {
    return { ok: false, error: `Horário fora do funcionamento (${dia.inicio} às ${dia.fim}).` };
  }
  const fimHora = minutesToTime(
    Number(input.hora.slice(0, 2)) * 60 + Number(input.hora.slice(3, 5)) + servico.duration,
  );
  if (fimHora > dia.fim) return { ok: false, error: "O serviço termina depois do fechamento." };
  if (await isFolga(tenant, profissional.id, input.data)) {
    return { ok: false, error: "A profissional não atende neste dia." };
  }
  if (isPastDateTime(input.data, input.hora, now)) {
    return { ok: false, error: "Escolha um horário no futuro." };
  }
  const antecedenciaMs = settings.antecedencia_minima_min * 60 * 1000;
  const [y, m, d] = input.data.split("-").map(Number);
  const [hh, mm] = input.hora.split(":").map(Number);
  const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
  if (slot.getTime() - now.getTime() < antecedenciaMs) {
    return { ok: false, error: `Agende com pelo menos ${settings.antecedencia_minima_min} min de antecedência.` };
  }
  if (await profissionalOcupada(tenant, profissional.id, input.data, input.hora, fimHora)) {
    return { ok: false, error: "Horário indisponível para esta profissional." };
  }

  const visao = await avaliarPlano(tenant, now);
  if (!visao.pode_criar) return { ok: false, error: visao.erro_criacao, status: 403 };
  if (input.antesDeGravar) {
    const barrado = await input.antesDeGravar();
    if (barrado) return { ok: false, error: barrado.error, status: barrado.status };
  }

  let cliente = await get<{ id: number; name: string }>(
    "SELECT id, name FROM clientes WHERE tenant_id = ? AND phone = ?",
    [tenant, telefone],
  );
  if (!cliente) {
    const res = await run(
      "INSERT INTO clientes (tenant_id, name, email, phone) VALUES (?, ?, ?, ?)",
      [tenant, nome, (input.email ?? "").trim(), telefone],
    );
    cliente = { id: Number(res.lastInsertRowid), name: nome };
  } else if (!input.publico && cliente.name !== nome) {
    await run("UPDATE clientes SET name = ? WHERE id = ? AND tenant_id = ?", [nome, cliente.id, tenant]);
  }

  const hojeISO = now.toISOString().slice(0, 10);
  let creditoOrigem = "avulso";
  let total = servico.price;
  let pacoteUsado: { id: number; creditos_restantes: number } | null = null;
  if (!input.publico) pacoteUsado = await pacoteComCredito(tenant, cliente.id, hojeISO);
  if (pacoteUsado) {
    creditoOrigem = "pacote";
    total = 0;
  }

  const sinalLiberado = visao.recursos.some((r) => r.id === "sinal_pix" && r.liberado);
  const sinalValor = sinalLiberado && total > 0 ? calcularSinal(settings.sinal_tipo, settings.sinal_valor, total) : 0;
  const pix = sinalValor > 0 ? pixDaLoja(settings, tenant, env, await nomeDaLoja(tenant, settings, env)) : null;
  let sinalPix = "";
  let pixPayload = "";
  if (pix) {
    pixPayload = buildPixPayload({ chave: pix.chave, nome: pix.nome, cidade: pix.cidade, valor: sinalValor });
    sinalPix = pixPayload;
  }
  const sinalStatus = sinalValor <= 0 ? "isento" : pixPayload ? "pendente" : "isento";

  const identifier = await nextBookingIdentifier();
  // Grava só se o horário continua livre, na MESMA instrução que confere:
  // dois pedidos ao mesmo tempo para o mesmo horário não passam os dois.
  const res = await run(
    `INSERT INTO agendamentos (tenant_id, identifier, cliente_id, servico_id, profissional_id, scheduled_date, start_time, end_time, status, origem, observacoes, termo_aceito, total, credito_origem, sinal_valor, sinal_status, sinal_pix)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'agendado', ?, ?, 1, ?, ?, ?, ?, ?
     WHERE NOT EXISTS (
       SELECT 1 FROM agendamentos
       WHERE tenant_id = ? AND profissional_id = ? AND scheduled_date = ?
         AND status IN ('agendado', 'confirmado', 'concluido')
         AND start_time < ? AND end_time > ?
     )`,
    [tenant, identifier, cliente.id, servico.id, profissional.id, input.data, input.hora, fimHora,
     input.origem ?? "agendamento_publico", (input.observacoes ?? "").trim(), total, creditoOrigem,
     sinalValor, sinalStatus, sinalPix,
     tenant, profissional.id, input.data, fimHora, input.hora],
  );
  if (!res.changes) return { ok: false, error: "Horário indisponível para esta profissional.", status: 409 };
  const bookingId = Number(res.lastInsertRowid);
  if (pacoteUsado) {
    // Débito condicionado: dois agendamentos ao mesmo tempo não gastam o
    // mesmo crédito. Sem crédito na hora, o horário fica avulso.
    const debito = await run(
      "UPDATE pacotes_clientes SET creditos_restantes = creditos_restantes - 1 WHERE id = ? AND tenant_id = ? AND creditos_restantes > 0",
      [pacoteUsado.id, tenant],
    );
    if (!debito.changes) {
      creditoOrigem = "avulso";
      total = servico.price;
      await run(
        "UPDATE agendamentos SET credito_origem = 'avulso', total = ? WHERE id = ? AND tenant_id = ?",
        [total, bookingId, tenant],
      );
    }
  }
  return {
    ok: true,
    bookingId,
    identifier,
    clienteId: cliente.id,
    creditoOrigem,
    total,
    sinalValor,
    sinalPix,
    pixPayload,
    marcaFacin: visao.marca_facin,
    marcaLinha: visao.marca_linha,
  };
}

/**
 * A dona desconta do pacote da cliente um agendamento avulso (feito pelo
 * link público). Débito condicionado no UPDATE: o mesmo crédito não paga
 * dois horários.
 */
export async function usarPacote(
  tenant: string, bookingId: number, now: Date = new Date(),
): Promise<{ ok: boolean; status?: 400 | 404 | 409; error?: string }> {
  const booking = await get<{ id: number; status: string; credito_origem: string; cliente_id: number }>(
    "SELECT id, status, credito_origem, cliente_id FROM agendamentos WHERE id = ? AND tenant_id = ?",
    [bookingId, tenant],
  );
  if (!booking) return { ok: false, status: 404, error: "Agendamento não encontrado." };
  if (booking.status === "cancelado") return { ok: false, status: 400, error: "Este agendamento foi cancelado." };
  if (booking.credito_origem === "pacote") return { ok: false, status: 409, error: "Este horário já foi pago com o pacote." };
  const pacote = await pacoteComCredito(tenant, booking.cliente_id, now.toISOString().slice(0, 10));
  if (!pacote) return { ok: false, status: 409, error: "A cliente não tem pacote com crédito." };
  const debito = await run(
    "UPDATE pacotes_clientes SET creditos_restantes = creditos_restantes - 1 WHERE id = ? AND tenant_id = ? AND creditos_restantes > 0",
    [pacote.id, tenant],
  );
  if (!debito.changes) return { ok: false, status: 409, error: "A cliente não tem pacote com crédito." };
  const marcou = await run(
    "UPDATE agendamentos SET credito_origem = 'pacote', total = 0, updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND credito_origem <> 'pacote'",
    [bookingId, tenant],
  );
  if (!marcou.changes) {
    await run("UPDATE pacotes_clientes SET creditos_restantes = creditos_restantes + 1 WHERE id = ? AND tenant_id = ?", [pacote.id, tenant]);
    return { ok: false, status: 409, error: "Este horário já foi pago com o pacote." };
  }
  return { ok: true };
}

/** Cancela um agendamento e devolve o crédito do pacote. */
export async function cancelBooking(tenant: string, bookingId: number): Promise<boolean> {
  const booking = await get<{ id: number; status: string; credito_origem: string; cliente_id: number }>(
    "SELECT id, status, credito_origem, cliente_id FROM agendamentos WHERE id = ? AND tenant_id = ?",
    [bookingId, tenant],
  );
  if (!booking || booking.status === "concluido" || booking.status === "cancelado") return false;
  // Condicionado ao status: dois cancelamentos ao mesmo tempo devolvem o
  // crédito do pacote uma vez só.
  const cancelou = await run(
    "UPDATE agendamentos SET status = 'cancelado', updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND status NOT IN ('concluido', 'cancelado')",
    [bookingId, tenant],
  );
  if (!cancelou.changes) return false;
  if (booking.credito_origem === "pacote") {
    const pacote = await get<{ id: number }>(
      `SELECT id FROM pacotes_clientes WHERE tenant_id = ? AND cliente_id = ?
       ORDER BY comprado_em DESC, id DESC LIMIT 1`,
      [tenant, booking.cliente_id],
    );
    if (pacote) {
      await run(
        "UPDATE pacotes_clientes SET creditos_restantes = creditos_restantes + 1 WHERE id = ? AND tenant_id = ?",
        [pacote.id, tenant],
      );
    }
  }
  return true;
}
