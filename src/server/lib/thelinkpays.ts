/**
 * Ligação com o thelinkpays: é lá que o plano pago deste app é vendido.
 *
 *  - A conta (account) no thelinkpays é o `tenant_id`. Nunca o e-mail.
 *  - Quem decide o que o grátis libera continua sendo o plano local
 *    (tabela tenant_plano). Este arquivo só sincroniza a linha do tenant:
 *      pago no thelinkpays  -> plano 'pago', origem 'thelinkpays';
 *      grátis no thelinkpays e a linha veio daqui -> volta a 'gratis'.
 *    A ativação manual do suporte (origem 'manual') nunca é desfeita aqui.
 *  - Sem THELINKPAYS_SECRET e THELINKPAYS_URL no Worker, nada muda.
 *  - Se o thelinkpays não responder, a linha fica como está e o erro vai
 *    para o log, sem a chave.
 *
 * O middleware do index.ts chama `configurarThelinkpays(c.env)` a cada
 * pedido, antes das rotas.
 */
import { get, run } from "../db.ts";
import { createThelinkpays, type Thelinkpays, type ThelinkpaysPlan } from "../core/thelinkpays-sdk.ts";

const TABELA = "tenant_plano";

let cliente: Thelinkpays | null = null;
let chaveAtual = "";

export function configurarThelinkpays(env: Record<string, unknown> | undefined): void {
  const secret = typeof env?.THELINKPAYS_SECRET === "string" ? env.THELINKPAYS_SECRET : "";
  const baseUrl = typeof env?.THELINKPAYS_URL === "string" ? env.THELINKPAYS_URL : "";
  const chave = secret && baseUrl ? `${baseUrl}|${secret}` : "";
  if (chave === chaveAtual) return;
  chaveAtual = chave;
  cliente = null;
  falhas.clear();
  if (!chave) return;
  try {
    cliente = createThelinkpays({ secret, baseUrl });
  } catch (err) {
    console.error("thelinkpays: configuração inválida", (err as Error).message);
  }
}

export function thelinkpaysLigado(): boolean {
  return cliente !== null;
}

/**
 * Falha recente por tenant: o SDK guarda só as respostas boas. Sem isto,
 * com o thelinkpays fora do ar, cada pedido de uma loja paga faria uma
 * chamada externa (e um anônimo multiplicaria a lentidão).
 */
const FALHA_MS = 60 * 1000;
const falhas = new Map<string, number>();

/** Plano do tenant no thelinkpays, ou null quando desligado ou fora do ar. */
export async function planoThelinkpays(tenant: string, ignorarFalha = false): Promise<ThelinkpaysPlan | null> {
  if (!cliente) return null;
  const falhou = falhas.get(tenant) ?? 0;
  if (!ignorarFalha && falhou > Date.now()) return null;
  try {
    const plano = await cliente.plan(tenant);
    falhas.delete(tenant);
    return plano;
  } catch (err) {
    const e = err as { status?: number; code?: string; message?: string };
    console.error("thelinkpays: plano indisponível", e.status ?? 0, e.code ?? "", e.message ?? "");
    if (falhas.size > 5000) falhas.clear();
    falhas.set(tenant, Date.now() + FALHA_MS);
    return null;
  }
}

export interface SincronizacaoPlano {
  ligado: boolean;
  /** Plano local depois da sincronização. */
  plano: "gratis" | "pago";
  /** De onde veio o plano local ('manual', 'thelinkpays'...). */
  origem: string;
  /** O thelinkpays respondeu agora (false quando desligado ou fora do ar). */
  respondeu: boolean;
}

async function linhaLocal(tenant: string): Promise<{ plano: string; origem: string }> {
  const row = await get<{ plano: string; origem: string }>(
    `SELECT plano, origem FROM ${TABELA} WHERE tenant_id = ?`,
    [tenant],
  );
  return { plano: row?.plano ?? "gratis", origem: row?.origem ?? "" };
}

/**
 * Lê o plano no thelinkpays e grava na linha local do tenant.
 * `atualizar` ignora a resposta guardada (volta do pagamento).
 */
export async function sincronizarPlano(tenant: string, atualizar = false): Promise<SincronizacaoPlano> {
  if (atualizar) cliente?.refresh(tenant);
  const remoto = await planoThelinkpays(tenant, atualizar);
  try {
    if (remoto?.plan === "paid") {
      await run(`INSERT OR IGNORE INTO ${TABELA} (tenant_id) VALUES (?)`, [tenant]);
      await run(
        `UPDATE ${TABELA} SET plano = 'pago', origem = 'thelinkpays' WHERE tenant_id = ? AND plano <> 'pago'`,
        [tenant],
      );
    } else if (remoto?.plan === "free") {
      await run(
        `UPDATE ${TABELA} SET plano = 'gratis' WHERE tenant_id = ? AND plano = 'pago' AND origem = 'thelinkpays'`,
        [tenant],
      );
    }
  } catch (err) {
    console.error("thelinkpays: não consegui gravar o plano", (err as Error).message);
  }
  let local = { plano: "gratis", origem: "" };
  try {
    local = await linhaLocal(tenant);
  } catch { /* tabela ainda não criada: grátis */ }
  return {
    ligado: thelinkpaysLigado(),
    plano: local.plano === "pago" ? "pago" : "gratis",
    origem: local.origem,
    respondeu: remoto !== null,
  };
}

/** Link de uso único (30 min) para o tenant assinar o plano pago. */
export async function linkDeUpgrade(tenant: string, returnUrl: string): Promise<string | null> {
  if (!cliente) return null;
  return cliente.upgradeUrl(tenant, returnUrl);
}
