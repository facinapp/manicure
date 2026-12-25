/**
 * Auth de tenants — cadastro de manicures, login e Google (Fase 3).
 *
 * Fluxos:
 *   - POST /api/auth/cadastro: cria a conta da manicure (e-mail + senha),
 *     o tenant com slug único, o seed próprio e a linha de `owner_auth`
 *     (jwt_secret, pin_hash vazio). Devolve token + tenant.
 *   - POST /api/auth/login: e-mail + senha -> garante `owner_auth` e
 *     devolve token + tenant.
 *   - POST /api/auth/google: id_token do Google (GIS), conferido no Google
 *     (core/google.ts: assinatura, aud, iss, exp, e-mail verificado) ->
 *     conta pelo google_sub, e só se o e-mail do Google é o da conta (pelo
 *     e-mail só a conta sem senha; e-mail com senha responde 409), cria o
 *     tenant quando é a primeira vez.
 *     Sem GOOGLE_CLIENT_ID, 503.
 *   - POST /api/auth/tenants: cria um tenant novo para a conta logada.
 *   - POST /api/auth/slug: troca o endereço do tenant uma vez só, antes do
 *     plano pago, movendo TODAS as tabelas do tenant.
 *
 * Limites (core/limite.ts, `tentar`: conta antes de conferir, numa
 * instrução só): login com 5 tentativas por e-mail ou 20 por IP em 15 min
 * bloqueia, cada bloqueio seguido dobra e há teto por dia; cadastro (e-mail
 * ou Google) no máximo 5 por IP por hora; Google, 20 conferências por IP em
 * 15 min.
 *
 * O token é sempre um JWT HMAC assinado com o `jwt_secret` da linha
 * `owner_auth` do tenant. O login por conta nunca depende do PIN do painel.
 */
import { Hono } from "hono";
import { get, run } from "../db.ts";
import { tenantId, slugifyTenant, isValidTenantSlug } from "../lib/tenancy.ts";
import { ensureOwnerAuthSecret, requireOwner } from "../lib/auth.ts";
import { signOwnerToken, hashPin, verifyPin, hashLegado, generateJwtSecret } from "../core/cripto.ts";
import { verificarIdTokenGoogle } from "../core/google.ts";
import {
  LIMITE_CONTA, LIMITE_IP, LIMITE_CADASTRO, LIMITE_CONSULTA, ipDoPedido, tentar, limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { seedTenant } from "../seed.ts";
import { getSettings, nomeDaLoja } from "../lib/settings.ts";
import { exigirUnidadeExtra, planoEhPago } from "../lib/plg.ts";
import { sincronizarPlano } from "../lib/thelinkpays.ts";

export const authRoutes = new Hono();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function issueToken(tenant: string): Promise<string> {
  const secret = await ensureOwnerAuthSecret(tenant);
  return signOwnerToken(secret, tenant, 24 * 60 * 60);
}

/** Todas as tabelas com `tenant_id` (fora `tenants`): a troca de endereço move todas. */
const TABELAS_DO_TENANT = [
  "tenant_contas", "owner_auth", "configuracoes", "profissionais", "folgas_profissional",
  "servicos", "profissional_servicos", "clientes", "produtos", "pacotes", "pacotes_clientes",
  "agendamentos", "agendamento_produtos", "lembretes_fila", "mensagens_agendadas",
  "mensagem_envios", "tenant_plano", "uso_mensal",
];

/**
 * Um endereço está em uso se QUALQUER tabela tem linha para ele, não só
 * `tenants`: uma manicure antiga (criada pelo setup de PIN de antes do
 * cadastro) tem `owner_auth` e dados sem linha em `tenants`, e tratar o
 * endereço dela como livre entregaria os dados (e o segredo do token) a quem
 * se cadastrasse com o mesmo nome.
 *
 * "solto": só há linhas de plano grátis/uso do mês, que versões antigas da
 * vitrine criavam para qualquer `?tenant=`. Essas (e só essas) podem ser
 * apagadas antes de ocupar o endereço.
 */
async function situacaoDoEndereco(slug: string): Promise<"livre" | "solto" | "ocupado"> {
  if (await get("SELECT 1 FROM tenants WHERE tenant_id = ?", [slug])) return "ocupado";
  // Endereço que uma manicure deixou ao trocar fica reservado para sempre:
  // links, cartões e QR antigos e a conta no thelinkpays usam esse nome.
  if (await get("SELECT 1 FROM slugs_antigos WHERE slug = ?", [slug])) return "ocupado";
  for (const tabela of TABELAS_DO_TENANT) {
    if (tabela === "tenant_plano" || tabela === "uso_mensal") continue;
    if (await get(`SELECT 1 FROM ${tabela} WHERE tenant_id = ? LIMIT 1`, [slug])) return "ocupado";
  }
  if (await get("SELECT 1 FROM tenant_plano WHERE tenant_id = ? AND (plano <> 'gratis' OR origem <> 'manual' OR usuarios_extras <> 0 OR unidades_extras <> 0)", [slug])) {
    return "ocupado";
  }
  const solto = await get("SELECT 1 FROM tenant_plano WHERE tenant_id = ?", [slug])
    ?? await get("SELECT 1 FROM uso_mensal WHERE tenant_id = ? LIMIT 1", [slug]);
  return solto ? "solto" : "livre";
}

async function limparEnderecoSolto(slug: string): Promise<void> {
  await run("DELETE FROM tenant_plano WHERE tenant_id = ? AND plano = 'gratis' AND origem = 'manual'", [slug]);
  await run("DELETE FROM uso_mensal WHERE tenant_id = ?", [slug]);
}

async function findOrCreateTenantForEmail(
  email: string, nomeNegocio: string, googleSub?: string,
): Promise<{ tenant: string; created: boolean }> {
  const existing = await get<{ tenant_id: string }>(
    "SELECT tenant_id FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  // Quem chama já recusou e-mail com conta; aqui só sobra a corrida de dois
  // pedidos iguais. Nunca liga o Google a uma conta pelo e-mail.
  if (existing?.tenant_id) return { tenant: existing.tenant_id, created: false };
  let slug = slugifyTenant(nomeNegocio) || slugifyTenant(email.split("@")[0]);
  if (!isValidTenantSlug(slug)) slug = `manicure-${Date.now().toString(36)}`;
  // Endereço em uso em QUALQUER tabela pula para o próximo (-2, -3...): o
  // cadastro nunca recebe o tenant, os dados nem o segredo de outra manicure.
  let candidate = "";
  for (let n = 1; n < 1000 && !candidate; n++) {
    const tentativa = n === 1 ? slug : `${slug}-${n}`;
    const situacao = await situacaoDoEndereco(tentativa);
    if (situacao === "ocupado") continue;
    if (situacao === "solto") await limparEnderecoSolto(tentativa);
    const res = await run("INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES (?, ?, '')", [tentativa, nomeNegocio]);
    if (res.changes) candidate = tentativa;
  }
  if (!candidate) throw new Error("Não achei endereço livre.");
  // A linha de owner_auth tem de nascer agora, com segredo novo.
  const segredo = await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)",
    [candidate, generateJwtSecret()],
  );
  if (!segredo.changes) {
    await run("DELETE FROM tenants WHERE tenant_id = ?", [candidate]);
    throw new Error("Endereço ocupado durante o cadastro.");
  }
  await run(
    "INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub) VALUES (?, ?, ?, '', ?)",
    [candidate, email, nomeNegocio, googleSub ?? ""],
  );
  await seedTenant(candidate, nomeNegocio);
  return { tenant: candidate, created: true };
}

authRoutes.post("/api/auth/cadastro", async (c) => {
  const body = await c.req.json().catch(() => null) as {
    email?: string; senha?: string; nome?: string; nome_negocio?: string; nome_estudio?: string;
  } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  const nomeNegocio = String(body?.nome_negocio ?? body?.nome_estudio ?? body?.nome ?? "").trim();
  if (!EMAIL_RE.test(email)) return c.json({ error: "E-mail inválido." }, 400);
  if (senha.length < 6) return c.json({ error: "A senha precisa de pelo menos 6 caracteres." }, 400);
  if (nomeNegocio.length < 2) return c.json({ error: "Informe o nome da manicure." }, 400);
  // Conta antes de criar (numa instrução só): rajada em paralelo não passa.
  const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const dupe = await get<{ email: string }>(
    "SELECT email FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (dupe) return c.json({ error: "Este e-mail já tem conta." }, 409);
  const { tenant } = await findOrCreateTenantForEmail(email, nomeNegocio);
  const senhaHash = await hashPin(senha);
  await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?", [senhaHash, email]);
  const token = await issueToken(tenant);
  return c.json({ ok: true, token, tenant }, 201);
});

authRoutes.post("/api/auth/login", async (c) => {
  const body = await c.req.json().catch(() => null) as { email?: string; senha?: string } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  if (!EMAIL_RE.test(email) || !senha) return c.json({ error: "E-mail ou senha inválidos." }, 400);
  const chaveConta = `senha:${email}`;
  // Conta a tentativa ANTES de conferir: pedidos em paralelo não furam o limite.
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const conta = await get<{ tenant_id: string; senha_hash: string }>(
    "SELECT tenant_id, senha_hash FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (!conta || !conta.senha_hash || !(await verifyPin(senha, conta.senha_hash))) {
    return c.json({ error: "E-mail ou senha incorretos." }, 401);
  }
  await limparTentativas(chaveConta);
  if (hashLegado(conta.senha_hash)) {
    await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?", [await hashPin(senha), email]);
  }
  const token = await issueToken(conta.tenant_id);
  return c.json({ ok: true, token, tenant: conta.tenant_id });
});

authRoutes.post("/api/auth/google", async (c) => {
  const clientId = (c.env as Record<string, unknown> | undefined)?.GOOGLE_CLIENT_ID;
  if (typeof clientId !== "string" || !clientId) {
    return c.json({ error: "O login com Google ainda não foi configurado — entre com e-mail e senha." }, 503);
  }
  const body = await c.req.json().catch(() => null) as { id_token?: string; nome_negocio?: string; nome_estudio?: string } | null;
  // Cada pedido dispara uma conferência no Google: limite por IP antes dela.
  const esperaGoogle = await tentar([[`google:${ipDoPedido(c)}`, LIMITE_CONSULTA]]);
  if (esperaGoogle > 0) return c.json({ error: mensagemBloqueio(esperaGoogle) }, 429);
  const claims = await verificarIdTokenGoogle(clientId, String(body?.id_token ?? ""));
  if (!claims) return c.json({ error: "Não consegui confirmar sua conta Google — tente de novo." }, 401);
  // A conta do Google entra só pelo google_sub. Pelo e-mail, só liga uma
  // conta que não tem senha nem Google (as antigas, sem como entrar). Se o
  // e-mail já tem senha, quem criou essa senha pode não ser a dona do e-mail
  // (o cadastro não confirma o e-mail): ligar aqui entregaria a manicure
  // dela a quem a pré-cadastrou. Nesse caso, 409: entre com a senha.
  const porSub = await get<{ tenant_id: string; email: string }>(
    "SELECT tenant_id, email FROM tenant_contas WHERE google_sub = ? AND google_sub <> ''", [claims.sub],
  );
  if (porSub) {
    // O google_sub pode ter sido plantado pelo código antigo (que gravava o
    // sub de um token sem assinatura em qualquer conta). Só entra se o
    // e-mail verificado do Google é o e-mail da conta.
    if (String(porSub.email ?? "").trim().toLowerCase() !== String(claims.email ?? "").trim().toLowerCase()) {
      return c.json({ error: "Esta conta Google não confere com o e-mail da conta. Entre com e-mail e senha." }, 409);
    }
    const token = await issueToken(porSub.tenant_id);
    return c.json({ ok: true, token, tenant: porSub.tenant_id });
  }
  const porEmail = await get<{ tenant_id: string; senha_hash: string; google_sub: string | null }>(
    "SELECT tenant_id, senha_hash, google_sub FROM tenant_contas WHERE email = ?", [claims.email],
  );
  if (porEmail) {
    if (porEmail.senha_hash || (porEmail.google_sub ?? "") !== "") {
      return c.json({ error: "Este e-mail já tem conta com senha. Entre com e-mail e senha." }, 409);
    }
    const ligou = await run(
      "UPDATE tenant_contas SET google_sub = ? WHERE email = ? AND senha_hash = '' AND COALESCE(google_sub, '') = ''",
      [claims.sub, claims.email],
    );
    if (!ligou.changes) return c.json({ error: "Este e-mail já tem conta. Entre com e-mail e senha." }, 409);
    const token = await issueToken(porEmail.tenant_id);
    return c.json({ ok: true, token, tenant: porEmail.tenant_id });
  }
  // Primeira entrada pelo Google cria a manicure: conta como cadastro.
  const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const nomeNegocio = String(body?.nome_negocio ?? body?.nome_estudio ?? claims.nome ?? "").trim() || "Minha manicure";
  const { tenant, created } = await findOrCreateTenantForEmail(claims.email, nomeNegocio, claims.sub);
  const token = await issueToken(tenant);
  return c.json({ ok: true, token, tenant, created }, created ? 201 : 200);
});

authRoutes.post("/api/auth/tenants", async (c) => {
  const tenant = tenantId(c);
  const bloqueio = await exigirUnidadeExtra(tenant);
  if (bloqueio) return c.json({ error: bloqueio }, 403);
  const body = await c.req.json().catch(() => null) as { nome_negocio?: string; nome_estudio?: string; email?: string } | null;
  const nomeNegocio = String(body?.nome_negocio ?? body?.nome_estudio ?? "").trim();
  const email = String(body?.email ?? "").trim().toLowerCase();
  if (nomeNegocio.length < 2) return c.json({ error: "Informe o nome da manicure." }, 400);
  if (email && !EMAIL_RE.test(email)) return c.json({ error: "E-mail inválido." }, 400);
  // Um e-mail que já tem conta nunca devolve o tenant dela: seria vazar (ou
  // ligar a esta conta) a manicure de outra pessoa.
  if (email && await get("SELECT 1 FROM tenant_contas WHERE email = ?", [email]).catch(() => null)) {
    return c.json({ error: "Este e-mail já tem conta." }, 409);
  }
  const { tenant: novo, created } = await findOrCreateTenantForEmail(email || `${tenant}@facin.app`, nomeNegocio);
  return c.json({ ok: true, tenant: novo, created }, created ? 201 : 200);
});


/**
 * Troca o endereço (slug) da manicure. Uma vez só, e antes do plano pago:
 * depois disso o endereço já está em cartão, anúncio e na conta do
 * thelinkpays (que é o tenant_id), e quem troca é o suporte. Move TODAS as
 * tabelas do tenant, inclusive plano, uso do mês e configurações.
 */
authRoutes.post("/api/auth/slug", async (c) => {
  const tenant = tenantId(c);
  if (!(await requireOwner(c as never))) return c.json({ error: "Login necessário." }, 401);
  const body = await c.req.json().catch(() => null) as { slug?: string } | null;
  const slug = String(body?.slug ?? "").trim().toLowerCase();
  if (!isValidTenantSlug(slug)) return c.json({ error: "Slug inválido. Use letras minúsculas, números e hífen." }, 400);
  if (slug === tenant) return c.json({ error: "Este já é o endereço da manicure." }, 400);
  const atual = await get<{ slug_trocado_em: string }>(
    "SELECT slug_trocado_em FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  if (!atual || atual.slug_trocado_em) {
    return c.json({ error: "O endereço já foi trocado uma vez. Para trocar de novo, fale com o suporte." }, 403);
  }
  // Lê o plano no thelinkpays agora (sem cache): uma assinatura paga que o
  // painel ainda não sincronizou também barra a troca, senão ela ficaria
  // presa ao endereço antigo, livre para outra pessoa pegar.
  const sinc = await sincronizarPlano(tenant, true);
  // thelinkpays ligado e fora do ar: não dá para saber se há assinatura paga
  // presa a este endereço. Recusa agora; a dona tenta de novo depois.
  if (sinc.ligado && !sinc.respondeu) {
    return c.json({ error: "Não consegui conferir o plano agora. Tente trocar o endereço daqui a alguns minutos." }, 503);
  }
  if (await planoEhPago(tenant)) {
    return c.json({ error: "Com o plano pago ativo, a troca de endereço é feita pelo suporte." }, 403);
  }
  // Em uso em qualquer tabela: 409, e nada do endereço novo é apagado. Só
  // as linhas soltas de plano grátis/uso (vitrine antiga) saem, para não
  // bater na chave primária no meio da troca.
  const situacao = await situacaoDoEndereco(slug);
  if (situacao === "ocupado") return c.json({ error: "Este endereço já está em uso." }, 409);
  if (situacao === "solto") await limparEnderecoSolto(slug);
  // Reserva o endereço antigo ANTES de mover: não há instante em que ele
  // fique livre para um cadastro. A chave primária barra a segunda troca
  // em paralelo da mesma manicure.
  const reservou = await run(
    "INSERT OR IGNORE INTO slugs_antigos (slug, tenant_id) VALUES (?, ?)", [tenant, slug],
  );
  if (!reservou.changes) {
    return c.json({ error: "O endereço já foi trocado uma vez. Para trocar de novo, fale com o suporte." }, 403);
  }
  // Condicionado a nunca ter trocado: duas trocas ao mesmo tempo não partem
  // a manicure em duas. Se o endereço novo foi tomado no meio, a chave
  // primária de `tenants` falha antes de mover qualquer tabela.
  const moveu = await run(
    "UPDATE tenants SET tenant_id = ?, slug_trocado_em = datetime('now') WHERE tenant_id = ? AND slug_trocado_em = ''",
    [slug, tenant],
  ).catch(() => ({ changes: 0 }));
  if (!moveu.changes) {
    await run("DELETE FROM slugs_antigos WHERE slug = ? AND tenant_id = ?", [tenant, slug]);
    return c.json({ error: "Este endereço já está em uso." }, 409);
  }
  for (const table of TABELAS_DO_TENANT) {
    await run(`UPDATE ${table} SET tenant_id = ? WHERE tenant_id = ?`, [slug, tenant]);
  }
  const token = await issueToken(slug);
  return c.json({ ok: true, tenant: slug, token });
});

authRoutes.get("/api/auth/me", async (c) => {
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  return c.json({ tenant, shopName: await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined) });
});
