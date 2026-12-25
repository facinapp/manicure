/**
 * Ativação manual do plano pelo suporte.
 *
 * POST /api/suporte/plano não passa pelo login da dona. O segredo
 * FACIN_SUPORTE_TOKEN vai no header x-facin-suporte. Sem o segredo
 * configurado, a rota fica desligada. Sem gateway e sem Pix automático.
 */
import { Hono } from "hono";
import { get } from "../db.ts";
import { DEFAULT_TENANT, tenantId } from "../lib/tenancy.ts";
import { definirPlano, relogioPedido, validarDefinicao } from "../lib/plg.ts";

export const suporteRoutes = new Hono();

/** Comparação em tempo constante para o segredo do suporte. */
export function segredoConfere(esperado: string, recebido: string): boolean {
  if (!esperado) return false;
  const a = new TextEncoder().encode(esperado);
  const b = new TextEncoder().encode(recebido);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

suporteRoutes.post("/api/suporte/plano", async (c) => {
  const env = (c.env ?? {}) as { FACIN_SUPORTE_TOKEN?: string; FACIN_TENANT_ID?: string };
  const esperado = env.FACIN_SUPORTE_TOKEN ?? "";
  if (!esperado) {
    return c.json({ error: "A ativação manual do plano não está ligada neste ambiente." }, 503);
  }
  const recebido = c.req.header("x-facin-suporte") ?? "";
  if (!segredoConfere(esperado, recebido)) {
    return c.json({ error: "Acesso do suporte inválido." }, 401);
  }
  const tenant = tenantId(c);
  const doDeploy = tenant === DEFAULT_TENANT || (env.FACIN_TENANT_ID != null && tenant === env.FACIN_TENANT_ID);
  const existe = doDeploy || await get<{ tenant_id: string }>(
    "SELECT tenant_id FROM tenants WHERE tenant_id = ?",
    [tenant],
  );
  if (!existe) return c.json({ error: "Manicure não encontrada." }, 404);
  const body = await c.req.json().catch(() => null) as {
    plano?: unknown; usuarios_extras?: unknown; unidades_extras?: unknown;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const parsed = validarDefinicao(body);
  if (!parsed.ok) return c.json({ error: parsed.error }, 400);
  const visao = await definirPlano(tenant, parsed, relogioPedido(c));
  return c.json(visao);
});
