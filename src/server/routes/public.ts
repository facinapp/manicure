/**
 * Rotas públicas — agendamento de serviços, sem login.
 *
 * Tudo aqui é público por natureza: serviços, profissionais, horários,
 * pacotes e o agendamento em si. O tenant vem de `?tenant=` (vitrine) ou
 * do host. Nada aqui toca dado da dona.
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId, DEFAULT_TENANT } from "../lib/tenancy.ts";
import { getSettings, horarioDoDia, isFolga, nomeDaLoja, pixDaLoja } from "../lib/settings.ts";
import { createBooking, cancelBooking } from "../lib/create-booking.ts";
import { getBookingByIdentifier, profissionalOcupada, profissionalFazServico } from "../lib/bookings.ts";
import { codigoPublicoValido } from "../lib/identifiers.ts";
import { carregarAgendamentoFila, gerarFilaParaAgendamento, limparFilaPendente } from "../lib/lembretes.ts";
import { digitsOnly, isValidPhoneBR, isValidDateBR, isValidTimeBR, minutesToTime } from "../../shared/format.ts";
import { ensureSeeded } from "../seed.ts";
import { avaliarPlano, relogioPedido } from "../lib/plg.ts";
import { LIMITE_PUBLICO, LIMITE_CONSULTA, ipDoPedido, tentar, mensagemBloqueio } from "../core/limite.ts";

export const publicRoutes = new Hono();

// Manicure que não existe (sem linha em `tenants`, fora o piloto) responde
// 404 antes de tudo: nenhuma rota aberta lê plano, conta uso nem cria linha
// para um `?tenant=` inventado.
publicRoutes.use("/api/public/*", async (c, next) => {
  const tenant = tenantId(c);
  if (tenant !== DEFAULT_TENANT && !(await get("SELECT 1 FROM tenants WHERE tenant_id = ?", [tenant]))) {
    // Endereço antigo (a manicure trocou): 404 com o endereço novo, para a
    // tela levar a cliente até lá. Nada é criado no nome antigo.
    const antigo = await get<{ tenant_id: string }>("SELECT tenant_id FROM slugs_antigos WHERE slug = ?", [tenant]);
    if (antigo) return c.json({ error: "Esta manicure mudou de endereço.", novo_endereco: antigo.tenant_id }, 404);
    return c.json({ error: "Manicure não encontrada." }, 404);
  }
  await next();
});

/**
 * Limite das rotas abertas (core/limite.ts, conta antes de fazer).
 * Agendar: 30 por hora por IP em cada manicure, contado só depois de o
 * pedido passar nas validações (erro de formulário e horário ocupado não
 * pesam). Sem teto da manicure inteira, que deixaria qualquer um travar a
 * agenda dela de fora.
 * Consultar, cancelar e remarcar: 20 em 15 min por IP em cada manicure.
 */
function esperaDe(chave: string, regra: typeof LIMITE_PUBLICO): Promise<number> {
  return tentar([[chave, regra]]);
}

function chaveConsulta(c: Parameters<typeof tenantId>[0]): string {
  return `consulta:${tenantId(c)}:${ipDoPedido(c as never)}`;
}

const CODIGO_ANTIGO = "Código não reconhecido. Se o seu código é do formato antigo (sem as 6 letras no fim), fale com a manicure para cancelar ou remarcar.";

/** Código do pedido em maiúsculas; `null` quando não é do formato novo. */
function codigoDoPedido(c: { req: { param: (k: string) => string } }): string | null {
  const codigo = String(c.req.param("id") ?? "").trim().toUpperCase();
  return codigoPublicoValido(codigo) ? codigo : null;
}

function shopFallback(c: { env?: unknown }, tenant: string, settings: Awaited<ReturnType<typeof getSettings>>): Promise<string> {
  return nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
}

/**
 * O que uma rota aberta mostra de um agendamento: só o necessário para a
 * cliente conferir, remarcar ou cancelar. Nada de observações, valores,
 * Pix, nome ou telefone.
 */
function agendamentoPublico(r: Record<string, unknown> | null) {
  if (!r) return null;
  return {
    identifier: r.identifier,
    scheduled_date: r.scheduled_date,
    start_time: r.start_time,
    end_time: r.end_time,
    status: r.status,
    servico_name: r.servico_name ?? "",
    profissional_name: r.profissional_name ?? "",
  };
}

publicRoutes.get("/api/public/loja", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  const tenantRow = await get<{ nome: string; whatsapp: string }>(
    "SELECT nome, whatsapp FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  const nome = settings.nome || tenantRow?.nome || await shopFallback(c, tenant, settings);
  const visao = await avaliarPlano(tenant, relogioPedido(c));
  return c.json({
    tenant,
    nome,
    whatsapp: settings.whatsapp || tenantRow?.whatsapp || "",
    endereco: settings.endereco,
    horarios: settings.horarios,
    pix: {
      configurado: pixDaLoja(settings, tenant, c.env as Record<string, unknown> | undefined, nome) !== null,
    },
    marca_facin: visao.marca_facin,
    marca_linha: visao.marca_linha,
    aceita_horario_novo: visao.pode_criar,
    aviso_agenda: visao.aviso_publico,
  });
});

publicRoutes.get("/api/public/servicos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await query(
    "SELECT id, name, description, duration, price, color, category FROM servicos WHERE tenant_id = ? ORDER BY name",
    [tenant],
  );
  return c.json({ servicos: rows });
});

publicRoutes.get("/api/public/profissionais", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const servicoId = Number(c.req.query("servico_id") ?? 0);
  let rows;
  if (Number.isInteger(servicoId) && servicoId > 0) {
    rows = await query(
      `SELECT p.id, p.name, p.title, p.color FROM profissionais p
       JOIN profissional_servicos ps ON ps.profissional_id = p.id AND ps.tenant_id = p.tenant_id
       WHERE p.tenant_id = ? AND ps.servico_id = ? ORDER BY p.name`,
      [tenant, servicoId],
    );
  } else {
    rows = await query(
      "SELECT id, name, title, color FROM profissionais WHERE tenant_id = ? ORDER BY name",
      [tenant],
    );
  }
  return c.json({ profissionais: rows });
});

publicRoutes.get("/api/public/pacotes", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const rows = await query(
    "SELECT id, nome, sessoes_inclusas, preco, validade_dias FROM pacotes WHERE tenant_id = ? AND ativo = 1 ORDER BY preco",
    [tenant],
  );
  return c.json({ pacotes: rows });
});

/**
 * Horários livres de um dia, para um serviço e uma profissional.
 * A duração do serviço define o bloco ocupado: não oferece horário que
 * invada o atendimento seguinte. `profissional_id=0` = qualquer
 * profissional que faça o serviço.
 */
publicRoutes.get("/api/public/disponibilidade", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const servicoId = Number(c.req.query("servico_id") ?? 0);
  const profissionalId = Number(c.req.query("profissional_id") ?? 0);
  const data = c.req.query("data") ?? "";
  if (!Number.isInteger(servicoId) || servicoId <= 0) return c.json({ error: "Escolha o serviço." }, 400);
  if (!isValidDateBR(data)) return c.json({ error: "Data inválida." }, 400);
  const servico = await get<{ id: number; name: string; duration: number; price: number }>(
    "SELECT id, name, duration, price FROM servicos WHERE id = ? AND tenant_id = ?",
    [servicoId, tenant],
  );
  if (!servico) return c.json({ error: "Serviço não encontrado." }, 404);
  const settings = await getSettings(tenant);
  const dia = horarioDoDia(settings, data);
  if (!dia) return c.json({ servico, data, horarios: [] });
  const profissionais = profissionalId > 0
    ? await query<{ id: number; name: string }>(
        "SELECT id, name FROM profissionais WHERE id = ? AND tenant_id = ?", [profissionalId, tenant],
      )
    : await query<{ id: number; name: string }>(
        `SELECT p.id, p.name FROM profissionais p
         JOIN profissional_servicos ps ON ps.profissional_id = p.id AND ps.tenant_id = p.tenant_id
         WHERE p.tenant_id = ? AND ps.servico_id = ? ORDER BY p.name`,
        [tenant, servicoId],
      );
  if (profissionais.length === 0) return c.json({ error: "Profissional não encontrada." }, 404);
  if (profissionalId > 0 && !(await profissionalFazServico(tenant, profissionalId, servicoId))) {
    return c.json({ error: "Esta profissional não faz este serviço." }, 400);
  }
  // Uma leitura de folgas + ocupações do dia (sem N+1 por slot × profissional).
  const profIds = profissionais.map((p) => p.id);
  const weekday = new Date(`${data}T12:00:00`).getDay();
  const folgaRows = profIds.length === 0 ? [] : await query<{ profissional_id: number }>(
    `SELECT profissional_id FROM folgas_profissional
     WHERE tenant_id = ? AND dia_semana = ? AND profissional_id IN (${profIds.map(() => "?").join(",")})`,
    [tenant, weekday, ...profIds],
  );
  const folgaSet = new Set(folgaRows.map((r) => r.profissional_id));
  const ocupacaoRows = profIds.length === 0 ? [] : await query<{ profissional_id: number; start_time: string; end_time: string }>(
    `SELECT profissional_id, start_time, end_time FROM agendamentos
     WHERE tenant_id = ? AND scheduled_date = ?
       AND status IN ('agendado', 'confirmado', 'concluido')
       AND profissional_id IN (${profIds.map(() => "?").join(",")})`,
    [tenant, data, ...profIds],
  );
  const ocupacoesPorProf = new Map<number, Array<{ start: string; end: string }>>();
  for (const row of ocupacaoRows) {
    const list = ocupacoesPorProf.get(row.profissional_id) ?? [];
    list.push({ start: row.start_time, end: row.end_time });
    ocupacoesPorProf.set(row.profissional_id, list);
  }
  const now = new Date();
  const antecedenciaMs = settings.antecedencia_minima_min * 60 * 1000;
  const inicioMin = Number(dia.inicio.slice(0, 2)) * 60 + Number(dia.inicio.slice(3, 5));
  const fimMin = Number(dia.fim.slice(0, 2)) * 60 + Number(dia.fim.slice(3, 5));
  const passo = Math.max(15, settings.intervalo_min);
  const horarios: Array<{ hora: string; profissionais: Array<{ id: number; name: string }> }> = [];
  for (let start = inicioMin; start + servico.duration <= fimMin; start += passo) {
    const hora = minutesToTime(start);
    const fimHora = minutesToTime(start + servico.duration);
    const [y, m, d] = data.split("-").map(Number);
    const [hh, mm] = hora.split(":").map(Number);
    const slot = new Date(y, m - 1, d, hh, mm, 0, 0);
    if (slot.getTime() - now.getTime() < antecedenciaMs) continue;
    const livres: Array<{ id: number; name: string }> = [];
    for (const prof of profissionais) {
      if (folgaSet.has(prof.id)) continue;
      const ocupacoes = ocupacoesPorProf.get(prof.id) ?? [];
      const ocupa = ocupacoes.some((o) => o.start < fimHora && o.end > hora);
      if (ocupa) continue;
      livres.push(prof);
    }
    if (livres.length > 0) horarios.push({ hora, profissionais: livres });
  }
  return c.json({ servico, data, horarios });
});

publicRoutes.post("/api/public/agendamentos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    nome?: string; telefone?: string; email?: string; servico_id?: number;
    profissional_id?: number; data?: string; hora?: string; observacoes?: string;
    termo_aceito?: boolean;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  let profissionalId = Number(body.profissional_id ?? 0);
  const servicoId = Number(body.servico_id ?? 0);
  if (profissionalId === 0) {
    const servico = await get<{ duration: number }>(
      "SELECT duration FROM servicos WHERE id = ? AND tenant_id = ?", [servicoId, tenant],
    );
    if (!servico) return c.json({ error: "Escolha o serviço." }, 400);
    const data = String(body.data ?? "");
    const hora = String(body.hora ?? "");
    const fimHora = minutesToTime(
      Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5)) + servico.duration,
    );
    const profissionais = await query<{ id: number }>(
      `SELECT p.id FROM profissionais p
       JOIN profissional_servicos ps ON ps.profissional_id = p.id AND ps.tenant_id = p.tenant_id
       WHERE p.tenant_id = ? AND ps.servico_id = ? ORDER BY p.id`,
      [tenant, servicoId],
    );
    let escolhido = 0;
    for (const prof of profissionais) {
      if (await isFolga(tenant, prof.id, data)) continue;
      if (await profissionalOcupada(tenant, prof.id, data, hora, fimHora)) continue;
      escolhido = prof.id;
      break;
    }
    if (!escolhido) return c.json({ error: "Horário indisponível." }, 409);
    profissionalId = escolhido;
  }
  const result = await createBooking(
    {
      tenant,
      nome: body.nome ?? "",
      telefone: body.telefone ?? "",
      email: body.email ?? "",
      servicoId,
      profissionalId,
      data: String(body.data ?? ""),
      hora: String(body.hora ?? ""),
      observacoes: body.observacoes ?? "",
      termoAceito: body.termo_aceito === true,
      origem: "agendamento_publico",
      // Pelo link, quem digita o telefone pode não ser a dona dele: nunca
      // renomeia a ficha nem gasta o pacote dela. A dona desconta no painel.
      publico: true,
      antesDeGravar: async () => {
        const espera = await esperaDe(`pub:${tenant}:${ipDoPedido(c)}`, LIMITE_PUBLICO);
        return espera > 0 ? { error: mensagemBloqueio(espera), status: 429 } : null;
      },
    },
    (c.env ?? {}) as Record<string, unknown>,
    relogioPedido(c),
  );
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
  const settings = await getSettings(tenant);
  const shopName = await shopFallback(c, tenant, settings);
  const apt = await carregarAgendamentoFila(tenant, result.bookingId!);
  if (apt) await gerarFilaParaAgendamento(tenant, shopName, apt, settings.lembrete_janelas);
  const booking = await getBookingByIdentifier(tenant, result.identifier!);
  return c.json({
    ok: true,
    identifier: result.identifier,
    total: result.total,
    sinal_valor: result.sinalValor,
    sinal_pix: result.sinalPix ?? "",
    pix_payload: result.pixPayload ?? "",
    marca_facin: result.marcaFacin ?? true,
    marca_linha: result.marcaLinha ?? "",
    // Ids internos e o status do sinal vão só para quem acabou de criar o horário.
    booking: booking
      ? {
        id: booking.id, sinal_status: booking.sinal_status,
        ...agendamentoPublico(booking as unknown as Record<string, unknown>),
      }
      : null,
  }, 201);
});

/**
 * Consulta de UM agendamento: código E telefone, os dois. Não existe lista
 * por telefone (com só o telefone, qualquer um veria e cancelaria o horário
 * de outra pessoa). A resposta é só data, hora, serviço, profissional e
 * status. Telefone no corpo, fora da URL e dos logs.
 */
publicRoutes.post("/api/public/agendamentos/:id/consultar", async (c) => {
  const espera = await esperaDe(chaveConsulta(c), LIMITE_CONSULTA);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const codigo = codigoDoPedido(c);
  if (!codigo) return c.json({ error: CODIGO_ANTIGO }, 404);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { telefone?: string } | null;
  const telefone = digitsOnly(body?.telefone ?? "");
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Informe o telefone com DDD." }, 400);
  const booking = await getBookingByIdentifier(tenant, codigo);
  if (!booking || booking.cliente_phone !== telefone) {
    return c.json({ error: "Agendamento não encontrado." }, 404);
  }
  return c.json({ agendamento: agendamentoPublico(booking as unknown as Record<string, unknown>) });
});

publicRoutes.post("/api/public/agendamentos/:id/cancelar", async (c) => {
  await ensureSeeded();
  const espera = await esperaDe(chaveConsulta(c), LIMITE_CONSULTA);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const codigo = codigoDoPedido(c);
  if (!codigo) return c.json({ error: CODIGO_ANTIGO }, 404);
  const tenant = tenantId(c);
  const identifier = codigo;
  const body = await c.req.json().catch(() => null) as { telefone?: string } | null;
  const telefone = digitsOnly(body?.telefone ?? "");
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Informe o telefone com DDD." }, 400);
  const booking = await getBookingByIdentifier(tenant, identifier);
  if (!booking || booking.cliente_phone !== telefone) {
    return c.json({ error: "Agendamento não encontrado." }, 404);
  }
  if (booking.status === "concluido" || booking.status === "cancelado") {
    return c.json({ error: "Este agendamento não pode ser cancelado." }, 400);
  }
  await cancelBooking(tenant, booking.id);
  return c.json({ ok: true });
});

publicRoutes.post("/api/public/agendamentos/:id/remarcar", async (c) => {
  await ensureSeeded();
  const espera = await esperaDe(chaveConsulta(c), LIMITE_CONSULTA);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const codigo = codigoDoPedido(c);
  if (!codigo) return c.json({ error: CODIGO_ANTIGO }, 404);
  const tenant = tenantId(c);
  const identifier = codigo;
  const body = await c.req.json().catch(() => null) as {
    telefone?: string; data?: string; hora?: string; profissional_id?: number;
  } | null;
  const telefone = digitsOnly(body?.telefone ?? "");
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Informe o telefone com DDD." }, 400);
  if (!isValidDateBR(String(body?.data ?? ""))) return c.json({ error: "Data inválida." }, 400);
  const booking = await getBookingByIdentifier(tenant, identifier);
  if (!booking || booking.cliente_phone !== telefone) {
    return c.json({ error: "Agendamento não encontrado." }, 404);
  }
  if (booking.status === "concluido" || booking.status === "cancelado") {
    return c.json({ error: "Este agendamento não pode ser remarcado." }, 400);
  }
  const profissionalId = Number(body?.profissional_id ?? booking.profissional_id);
  // A profissional do corpo tem de ser desta manicure.
  const profissional = await get<{ id: number }>(
    "SELECT id FROM profissionais WHERE id = ? AND tenant_id = ?", [profissionalId, tenant],
  );
  if (!profissional) return c.json({ error: "Profissional não encontrada." }, 400);
  const hora = String(body?.hora ?? "");
  if (!isValidTimeBR(hora)) return c.json({ error: "Hora inválida." }, 400);
  const servico = await get<{ duration: number }>(
    "SELECT duration FROM servicos WHERE id = ? AND tenant_id = ?", [booking.servico_id, tenant],
  );
  if (!servico) return c.json({ error: "Serviço não encontrado." }, 404);
  const settings = await getSettings(tenant);
  const dia = horarioDoDia(settings, String(body!.data));
  if (!dia) return c.json({ error: "A manicure não abre neste dia." }, 400);
  if (hora < dia.inicio || hora >= dia.fim) return c.json({ error: "Horário fora do funcionamento." }, 400);
  const fimHora = minutesToTime(Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5)) + servico.duration);
  if (fimHora > dia.fim) return c.json({ error: "O serviço termina depois do fechamento." }, 400);
  if (await isFolga(tenant, profissionalId, String(body!.data))) {
    return c.json({ error: "A profissional não atende neste dia." }, 400);
  }
  if (!(await profissionalFazServico(tenant, profissionalId, booking.servico_id))) {
    return c.json({ error: "Esta profissional não faz este serviço." }, 400);
  }
  if (await profissionalOcupada(tenant, profissionalId, String(body!.data), hora, fimHora, booking.id)) {
    return c.json({ error: "Horário indisponível." }, 409);
  }
  // Só muda se o horário novo continua livre e o agendamento segue ativo,
  // na mesma instrução: duas remarcações ao mesmo tempo não ocupam o mesmo horário.
  const remarcou = await run(
    `UPDATE agendamentos SET scheduled_date = ?, start_time = ?, end_time = ?, profissional_id = ?, updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ? AND status IN ('agendado', 'confirmado')
       AND NOT EXISTS (
         SELECT 1 FROM agendamentos o
         WHERE o.tenant_id = ? AND o.profissional_id = ? AND o.scheduled_date = ? AND o.id <> ?
           AND o.status IN ('agendado', 'confirmado', 'concluido')
           AND o.start_time < ? AND o.end_time > ?
       )`,
    [String(body!.data), hora, fimHora, profissionalId, booking.id, tenant,
     tenant, profissionalId, String(body!.data), booking.id, fimHora, hora],
  );
  if (!remarcou.changes) return c.json({ error: "Horário indisponível." }, 409);
  await limparFilaPendente(tenant, booking.id);
  const apt = await carregarAgendamentoFila(tenant, booking.id);
  if (apt) await gerarFilaParaAgendamento(tenant, await shopFallback(c, tenant, settings), apt, settings.lembrete_janelas);
  const updated = await getBookingByIdentifier(tenant, identifier);
  return c.json({ ok: true, booking: agendamentoPublico(updated as unknown as Record<string, unknown> | null) });
});

publicRoutes.get("/api/public/auth-config", async (c) => {
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({
    tenant,
    google: true,
    emailSenha: true,
    pin: true,
    shopName: await shopFallback(c, tenant, settings),
  });
});

publicRoutes.get("/api/public/tenant", async (c) => {
  const tenant = tenantId(c);
  const row = await get<{ nome: string; whatsapp: string }>(
    "SELECT nome, whatsapp FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  return c.json({ tenant, nome: row?.nome ?? "", whatsapp: row?.whatsapp ?? "" });
});
