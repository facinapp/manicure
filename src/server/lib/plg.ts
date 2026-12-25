/**
 * Plano da manicure (PLG).
 *
 * A métrica é agendamento concluído no mês de Brasília. Marcar horário
 * não conta. Cada agendamento conta uma vez. No grátis, bater o teto abre
 * 72 horas em que tudo segue; depois disso só horário novo para. Plano
 * pago não tem teto. Ativação é manual, sem cobrança nesta tela.
 */
import { get, query, run } from "../db.ts";
import { PLG, formatarReais } from "./plg-config.ts";
import { sincronizarPlano, thelinkpaysLigado } from "./thelinkpays.ts";

export type PlanoCodigo = "gratis" | "pago";
export type EstadoPlano = "dentro" | "carencia" | "bloqueado" | "pago";
export type RecursoPago =
  | "relatorios"
  | "caixa_avancado"
  | "produtos"
  | "pacotes"
  | "hora_de_voltar"
  | "sinal_pix";

export interface PlanoVisao {
  tenant: string;
  plano: PlanoCodigo;
  origem: "manual";
  ativado_em: string | null;
  metrica: typeof PLG.metrica;
  uso: number;
  teto: number | null;
  ilimitado: boolean;
  mes: string;
  mes_label: string;
  estado: EstadoPlano;
  pode_criar: boolean;
  erro_criacao: string;
  aviso_painel: string;
  aviso_publico: string;
  carencia_inicio: string | null;
  carencia_fim: string | null;
  carencia_fim_label: string;
  marca_facin: boolean;
  marca_linha: string;
  cobranca_ativa: false;
  proposta_aviso: string;
  proposta: Array<{ nome: string; valor: string; nota: string }>;
  gratis: Array<{ nome: string; texto: string }>;
  recursos: Array<{ id: string; nome: string; texto: string; liberado: boolean }>;
  usuarios_extras: number;
  unidades_extras: number;
  limite_usuarios: number;
  limite_unidades: number;
}

interface PlanoRow {
  plano: string;
  ativado_em: string | null;
  origem: string | null;
  carencia_inicio: string | null;
  carencia_mes: string | null;
  usuarios_extras: number;
  unidades_extras: number;
}

const PROPOSTA_AVISO =
  "Proposta. Ainda sem cobrança. O dono do facin ainda não fechou estes valores. Registrar o plano aqui não debita nada.";

const ERRO_RECURSO: Record<RecursoPago, string> = {
  relatorios: "A receita por período entra no plano pago. O suporte do facin registra a mudança à mão. Nada é cobrado por aqui.",
  caixa_avancado: "O fechamento por período entra no plano pago. O caixa do dia continua liberado.",
  produtos: "A venda de produtos no balcão entra no plano pago. O suporte do facin registra a mudança à mão. Nada é cobrado por aqui.",
  pacotes: "Pacotes de sessões entram no plano pago. O suporte do facin registra a mudança à mão. Nada é cobrado por aqui.",
  hora_de_voltar: "A lista Hora de voltar entra no plano pago. A mensagem sai no seu WhatsApp, um toque por cliente. Nada é cobrado por aqui.",
  sinal_pix: "O sinal via Pix entra no plano pago. No grátis o horário segue sem sinal.",
};

const ERRO_UNIDADE =
  "A segunda unidade entra como acréscimo do plano pago. O suporte do facin registra à mão. Nada é cobrado por aqui.";

/** Relógio do pedido. O header só vale com FACIN_TEST_CLOCK=1, que não vai para produção. */
export function relogioPedido(c: {
  env?: { FACIN_TEST_CLOCK?: string };
  req?: { header?: (name: string) => string | undefined };
}): Date {
  if (c.env?.FACIN_TEST_CLOCK === "1") {
    const raw = c.req?.header?.("x-facin-agora");
    if (raw) {
      const d = new Date(raw);
      if (!Number.isNaN(d.getTime())) return d;
    }
  }
  return new Date();
}

/** Mês AAAA-MM no fuso de Brasília. A virada é meia-noite daqui, não de UTC. */
export function mesEmSaoPaulo(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: PLG.fuso,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const year = parts.find((p) => p.type === "year")?.value ?? "0000";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  return `${year}-${month}`;
}

export function rotuloMes(mes: string): string {
  const [y, m] = mes.split("-").map(Number);
  const ref = new Date(Date.UTC(y, (m || 1) - 1, 15, 15, 0, 0));
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: PLG.fuso,
    month: "long",
    year: "numeric",
  }).format(ref);
}

function formatarDataHoraSP(date: Date): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: PLG.fuso,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function fimCarencia(inicioIso: string): Date {
  return new Date(Date.parse(inicioIso) + PLG.carenciaHoras * 60 * 60 * 1000);
}

function mensagemBloqueio(): string {
  return `O plano grátis chegou a ${PLG.tetoGratis} agendamentos concluídos neste mês e as ${PLG.carenciaHoras} horas para continuar marcando acabaram. Horário novo volta no mês que vem, ou quando o suporte do facin registrar o plano pago. A agenda que já está marcada, o caixa e os atendimentos seguem normais.`;
}

function mensagemPublica(): string {
  return "A agenda não está recebendo horários novos agora. Os horários já marcados continuam valendo.";
}

/**
 * Plano pago que veio do thelinkpays é conferido lá sempre que é lido (o
 * SDK guarda a resposta por 1 min): quem cancelou a assinatura volta ao
 * grátis no próximo pedido, sem depender de a dona abrir a tela do plano.
 * Ativação manual do suporte não é tocada. thelinkpays fora do ar: fica
 * como está.
 */
async function lerRow(tenant: string): Promise<PlanoRow> {
  const row = await lerRowLocal(tenant);
  if (row.plano === "pago" && row.origem === "thelinkpays" && thelinkpaysLigado()) {
    await sincronizarPlano(tenant);
    return lerRowLocal(tenant);
  }
  return row;
}

async function lerRowLocal(tenant: string): Promise<PlanoRow> {
  const row = await get<PlanoRow>(
    `SELECT plano, ativado_em, origem, carencia_inicio, carencia_mes, usuarios_extras, unidades_extras
     FROM tenant_plano WHERE tenant_id = ?`,
    [tenant],
  );
  return row ?? {
    plano: "gratis",
    ativado_em: null,
    origem: "manual",
    carencia_inicio: null,
    carencia_mes: null,
    usuarios_extras: 0,
    unidades_extras: 0,
  };
}

async function contarMes(tenant: string, mes: string): Promise<number> {
  const row = await get<{ n: number }>(
    "SELECT COUNT(*) as n FROM agendamentos WHERE tenant_id = ? AND uso_mes = ?",
    [tenant, mes],
  );
  const n = Number(row?.n ?? 0);
  if (n === 0) return 0;
  await run(
    `INSERT INTO uso_mensal (tenant_id, mes, quantidade) VALUES (?, ?, ?)
     ON CONFLICT(tenant_id, mes) DO UPDATE SET quantidade = excluded.quantidade`,
    [tenant, mes, n],
  );
  return n;
}

async function abrirCarencia(tenant: string, mes: string, now: Date): Promise<void> {
  const inicio = now.toISOString();
  await run(
    `INSERT INTO tenant_plano (tenant_id, plano, origem, carencia_inicio, carencia_mes)
     VALUES (?, 'gratis', 'manual', ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET
       carencia_inicio = excluded.carencia_inicio,
       carencia_mes = excluded.carencia_mes,
       updated_at = datetime('now')
     WHERE COALESCE(tenant_plano.carencia_mes, '') != excluded.carencia_mes
        OR tenant_plano.carencia_inicio IS NULL`,
    [tenant, inicio, mes],
  );
}

function listaRecursos(pago: boolean): PlanoVisao["recursos"] {
  return [
    { id: "relatorios", nome: "Receita por período", texto: "O que dá mais dinheiro: alongamento, esmaltação, mão e pé.", liberado: pago },
    { id: "caixa_avancado", nome: "Caixa por período", texto: "Fechamento de vários dias e comissão quando há mais de uma profissional. O caixa do dia continua no grátis.", liberado: pago },
    { id: "produtos", nome: "Produtos no balcão", texto: "Esmalte, base, óleo de cutícula e kit, com estoque e alerta de estoque baixo.", liberado: pago },
    { id: "pacotes", nome: "Pacotes de sessões", texto: "4 mãos, 4 mãos e pés, e mensal de esmaltação em gel. O crédito volta se a cliente cancelar.", liberado: pago },
    { id: "hora_de_voltar", nome: "Hora de voltar", texto: "Quem quebrou o ciclo da unha, com mensagem pronta. O envio é no seu WhatsApp, um toque por cliente.", liberado: pago },
    { id: "sinal_pix", nome: "Sinal via Pix", texto: "Para alongamento e manutenção. Você confirma o Pix à mão. Sem cobrança automática.", liberado: pago },
    { id: "marca", nome: "Página sem a marca facin", texto: "A linha some do link público e da tela de horário marcado.", liberado: pago },
  ];
}

function montar(
  tenant: string,
  row: PlanoRow,
  mes: string,
  uso: number,
  now: Date,
): PlanoVisao {
  const pago = row.plano === "pago";
  const extrasUsuario = Math.max(0, Number(row.usuarios_extras) || 0);
  const extrasUnidade = Math.max(0, Number(row.unidades_extras) || 0);
  let estado: EstadoPlano = "dentro";
  let podeCriar = true;
  let erro = "";
  let avisoPainel = "";
  let avisoPublico = "";
  let carenciaInicio: string | null = null;
  let carenciaFim: string | null = null;
  let carenciaLabel = "";

  if (pago) {
    estado = "pago";
    avisoPainel = `${uso} agendamentos concluídos neste mês. No plano pago não há teto.`;
  } else if (uso < PLG.tetoGratis) {
    estado = "dentro";
    avisoPainel = uso === 0
      ? `Nenhum agendamento concluído em ${rotuloMes(mes)}. A contagem sobe quando você conclui o atendimento, e zera quando o mês vira.`
      : `${uso} de ${PLG.tetoGratis} agendamentos concluídos neste mês. A contagem sobe na conclusão, e zera quando o mês vira.`;
  } else {
    const mesmaJanela = row.carencia_mes === mes && !!row.carencia_inicio;
    const inicio = mesmaJanela ? new Date(row.carencia_inicio as string) : now;
    const fim = fimCarencia(inicio.toISOString());
    carenciaInicio = inicio.toISOString();
    carenciaFim = fim.toISOString();
    carenciaLabel = formatarDataHoraSP(fim);
    if (now.getTime() < fim.getTime()) {
      estado = "carencia";
      avisoPainel = `Você concluiu ${uso} agendamentos neste mês, o teto do plano grátis. Nas próximas ${PLG.carenciaHoras} horas, até ${carenciaLabel}, ainda dá para marcar horário novo. Depois disso, horário novo espera o mês seguinte. A agenda marcada, o caixa e os atendimentos não param.`;
    } else {
      estado = "bloqueado";
      podeCriar = false;
      erro = mensagemBloqueio();
      avisoPainel = erro;
      avisoPublico = mensagemPublica();
    }
  }

  const proposta = PLG.propostaCentavos;
  return {
    tenant,
    plano: pago ? "pago" : "gratis",
    origem: "manual",
    ativado_em: row.ativado_em,
    metrica: PLG.metrica,
    uso,
    teto: pago ? null : PLG.tetoGratis,
    ilimitado: pago,
    mes,
    mes_label: rotuloMes(mes),
    estado,
    pode_criar: podeCriar,
    erro_criacao: erro,
    aviso_painel: avisoPainel,
    aviso_publico: avisoPublico,
    carencia_inicio: estado === "carencia" || estado === "bloqueado" ? carenciaInicio : null,
    carencia_fim: estado === "carencia" || estado === "bloqueado" ? carenciaFim : null,
    carencia_fim_label: carenciaLabel,
    marca_facin: !pago,
    marca_linha: pago ? "" : PLG.marcaLinha,
    cobranca_ativa: false,
    proposta_aviso: PROPOSTA_AVISO,
    proposta: [
      { nome: "Plano pago", valor: formatarReais(proposta.planoMensal), nota: "por mês" },
      { nome: "Plano pago no anual", valor: formatarReais(proposta.planoAnualPorMes), nota: "por mês, na proposta anual" },
      { nome: "Profissional extra", valor: formatarReais(proposta.usuarioExtra), nota: "por mês, com o próprio acesso no painel" },
      { nome: "Segunda unidade", valor: formatarReais(proposta.unidadeExtra), nota: "por mês, outro ponto de atendimento" },
    ],
    gratis: [
      { nome: "Link da manicure", texto: "Página pública para a cliente agendar." },
      { nome: "Agendamento em 3 passos", texto: "Serviço, profissional e horário, com a duração real." },
      { nome: "Agenda do dia", texto: "Confirmar, concluir e cancelar o que já está marcado." },
      { nome: "Ficha da cliente", texto: "Cor, esmalte e o que ela costuma pedir." },
      { nome: "Caixa do dia", texto: "O que entrou hoje, por forma de pagamento." },
    ],
    recursos: listaRecursos(pago),
    usuarios_extras: extrasUsuario,
    unidades_extras: extrasUnidade,
    limite_usuarios: PLG.usuariosInclusos + (pago ? extrasUsuario : 0),
    limite_unidades: PLG.unidadesInclusas + (pago ? extrasUnidade : 0),
  };
}

/** Lê o plano, sincroniza o contador do mês e abre a folga se o teto acabou de ser atingido. */
export async function avaliarPlano(tenant: string, now: Date = new Date()): Promise<PlanoVisao> {
  const mes = mesEmSaoPaulo(now);
  let row = await lerRow(tenant);
  const uso = await contarMes(tenant, mes);
  const pago = row.plano === "pago";
  if (!pago && uso >= PLG.tetoGratis && (row.carencia_mes !== mes || !row.carencia_inicio)) {
    await abrirCarencia(tenant, mes, now);
    row = await lerRow(tenant);
  }
  return montar(tenant, row, mes, uso, now);
}

/**
 * Marca o agendamento concluído no mês corrente, uma vez. Chamar de novo
 * não soma. Agendamento que não está concluído não entra.
 */
export async function registrarConclusao(
  tenant: string,
  agendamentoId: number,
  now: Date = new Date(),
): Promise<{ contou: boolean; uso: number }> {
  const mes = mesEmSaoPaulo(now);
  const res = await run(
    `UPDATE agendamentos SET uso_mes = ?
     WHERE id = ? AND tenant_id = ? AND status = 'concluido' AND COALESCE(uso_mes, '') = ''`,
    [mes, agendamentoId, tenant],
  );
  const visao = await avaliarPlano(tenant, now);
  return { contou: (res.changes ?? 0) > 0, uso: visao.uso };
}

export async function exigirPago(tenant: string, recurso: RecursoPago): Promise<string | null> {
  const row = await lerRow(tenant);
  if (row.plano === "pago") return null;
  return ERRO_RECURSO[recurso];
}

/** O tenant está no plano pago? (troca de endereço só antes disso) */
export async function planoEhPago(tenant: string): Promise<boolean> {
  return (await lerRow(tenant)).plano === "pago";
}

/** Segunda unidade só com plano pago e o acréscimo registrado à mão. */
export async function exigirUnidadeExtra(tenant: string): Promise<string | null> {
  const row = await lerRow(tenant);
  if (row.plano === "pago" && Number(row.unidades_extras) >= 1) return null;
  return ERRO_UNIDADE;
}

function inteiroOuNull(value: unknown): number | undefined | "invalido" {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 99) return "invalido";
  return value;
}

export async function definirPlano(
  tenant: string,
  input: { plano: PlanoCodigo; usuariosExtras?: number; unidadesExtras?: number },
  now: Date = new Date(),
): Promise<PlanoVisao> {
  const atual = await lerRow(tenant);
  const usuarios = input.usuariosExtras ?? Math.max(0, Number(atual.usuarios_extras) || 0);
  const unidades = input.unidadesExtras ?? Math.max(0, Number(atual.unidades_extras) || 0);
  const virandoPago = input.plano === "pago" && atual.plano !== "pago";
  const ativado = input.plano === "pago"
    ? (virandoPago || !atual.ativado_em ? now.toISOString() : atual.ativado_em)
    : atual.ativado_em;
  await run(
    `INSERT INTO tenant_plano (tenant_id, plano, ativado_em, origem, usuarios_extras, unidades_extras)
     VALUES (?, ?, ?, 'manual', ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET
       plano = excluded.plano,
       ativado_em = excluded.ativado_em,
       origem = 'manual',
       usuarios_extras = excluded.usuarios_extras,
       unidades_extras = excluded.unidades_extras,
       updated_at = datetime('now')`,
    [tenant, input.plano, ativado, usuarios, unidades],
  );
  return avaliarPlano(tenant, now);
}

export function validarDefinicao(body: {
  plano?: unknown;
  usuarios_extras?: unknown;
  unidades_extras?: unknown;
}): { ok: true; plano: PlanoCodigo; usuariosExtras?: number; unidadesExtras?: number } | { ok: false; error: string } {
  if (body.plano !== "gratis" && body.plano !== "pago") {
    return { ok: false, error: "Informe o plano: grátis ou pago." };
  }
  const usuarios = inteiroOuNull(body.usuarios_extras);
  const unidades = inteiroOuNull(body.unidades_extras);
  if (usuarios === "invalido" || unidades === "invalido") {
    return { ok: false, error: "Profissional extra e segunda unidade são números inteiros, a partir de zero." };
  }
  return { ok: true, plano: body.plano, usuariosExtras: usuarios, unidadesExtras: unidades };
}

/** Garante as tabelas do plano no D1 que ainda não recebeu a migração. */
export async function ensurePlg(): Promise<void> {
  const done = await get<{ value: string }>("SELECT value FROM _meta WHERE key = 'plg_v1'");
  if (done?.value === "1") return;
  await run(
    `CREATE TABLE IF NOT EXISTS tenant_plano (
      tenant_id TEXT PRIMARY KEY,
      plano TEXT NOT NULL DEFAULT 'gratis' CHECK (plano IN ('gratis', 'pago')),
      ativado_em TEXT,
      origem TEXT NOT NULL DEFAULT 'manual',
      carencia_inicio TEXT,
      carencia_mes TEXT,
      usuarios_extras INTEGER NOT NULL DEFAULT 0,
      unidades_extras INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT DEFAULT (datetime('now'))
    )`,
  );
  await run(
    `CREATE TABLE IF NOT EXISTS uso_mensal (
      tenant_id TEXT NOT NULL,
      mes TEXT NOT NULL,
      quantidade INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (tenant_id, mes)
    )`,
  );
  const cols = await query<{ name: string }>("PRAGMA table_info(agendamentos)");
  if (!cols.some((c) => c.name === "uso_mes")) {
    await run("ALTER TABLE agendamentos ADD COLUMN uso_mes TEXT NOT NULL DEFAULT ''");
  }
  await run("CREATE INDEX IF NOT EXISTS idx_agendamentos_uso ON agendamentos(tenant_id, uso_mes)");
  await run("CREATE INDEX IF NOT EXISTS idx_uso_mensal_tenant ON uso_mensal(tenant_id, mes)");
  await run("INSERT OR REPLACE INTO _meta (key, value) VALUES ('plg_v1', '1')");
}
