import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";

// Proteções antes da venda no thelinkpays: uma estranha que se cadastra
// nunca alcança os dados de outra manicure. Aqui o pedido vai SEM o token
// automático dos outros testes: cada chamada leva só o que o teste passa.

function proximoDiaUtil(dias = 1): string {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, env);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
  };
  return { req, sqlite };
}

let contas = 0;
async function criarManicure(req: ReturnType<typeof setup>["req"], nome: string) {
  const n = ++contas;
  const r = await req("POST", "/api/auth/cadastro", {
    email: `dona${n}@manicure.com`, senha: "senha123", nome_negocio: nome,
  }, { "cf-connecting-ip": `198.51.100.${n}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant = r.body.tenant as string;
  return { tenant, email: `dona${n}@manicure.com`, auth: { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

async function primeiros(req: ReturnType<typeof setup>["req"], tenant: string) {
  const s = await req("GET", `/api/public/servicos?tenant=${tenant}`);
  const servico = s.body.servicos[0].id as number;
  const p = await req("GET", `/api/public/profissionais?tenant=${tenant}&servico_id=${servico}`);
  return { servico, profissional: p.body.profissionais[0].id as number };
}

function jwtSemAssinatura(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none", typ: "JWT" })}.${b64(payload)}.`;
}

test("google: token forjado com o e-mail da dona não entra; sem GOOGLE_CLIENT_ID, 503", async (t) => {
  const original = globalThis.fetch;
  // O Google recusa o token forjado (tokeninfo responde 400).
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "invalid_token" }), { status: 400 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  const forjado = jwtSemAssinatura({ sub: "x", email: "dona1@manicure.com", email_verified: true });

  const desligado = setup();
  const semId = await desligado.req("POST", "/api/auth/google", { id_token: forjado });
  assert.equal(semId.status, 503);

  const { req } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarManicure(req, "Manicure da Vítima");
  const r = await req("POST", "/api/auth/google", { id_token: jwtSemAssinatura({ sub: "x", email: vitima.email }) });
  assert.equal(r.status, 401);
  assert.equal(r.body.token, undefined);
});

test("setup: PIN de outra manicure dá 404; manicure cadastrada sem token não ganha PIN", async () => {
  const { req, sqlite } = setup();
  const naoExiste = await req("POST", "/api/owner/setup", { pin: "1234" }, { "x-facin-tenant": "manicure-alheia" });
  assert.equal(naoExiste.status, 404);
  assert.equal((sqlite.prepare("SELECT COUNT(*) as n FROM owner_auth WHERE tenant_id = 'manicure-alheia'").get() as { n: number }).n, 0);
  const vitima = await criarManicure(req, "Manicure Alvo");
  const ataque = await req("POST", "/api/owner/setup", { pin: "1234" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(ataque.status, 401);
  const row = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(vitima.tenant) as { pin_hash: string };
  assert.equal(row.pin_hash, "", "o PIN da manicure foi sobrescrito sem login");
  const login = await req("POST", "/api/owner/login", { pin: "1234" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(login.status, 401);
  // Com outra conta já criada, o piloto `default` também não cria PIN sem token.
  const piloto = await req("POST", "/api/owner/setup", { pin: "1234" });
  assert.equal(piloto.status, 404);
  // Logada na conta, a dona cria o PIN dela.
  const daConta = await req("POST", "/api/owner/setup", { pin: "5678" }, vitima.auth);
  assert.equal(daConta.status, 200, JSON.stringify(daConta.body));
});

test("guarda: sem token é 401 mesmo sem PIN; token de outra manicure também", async () => {
  const { req } = setup();
  const semNada = await req("GET", "/api/owner/resumo");
  assert.equal(semNada.status, 401);
  const a = await criarManicure(req, "Manicure A");
  const b = await criarManicure(req, "Manicure B");
  assert.equal((await req("GET", "/api/owner/clientes", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  assert.equal((await req("GET", "/api/settings", undefined, { "x-facin-tenant": a.tenant })).status, 401);
  const cruzado = await req("GET", "/api/owner/clientes", undefined, { authorization: b.auth.authorization, "x-facin-tenant": a.tenant });
  assert.equal(cruzado.status, 401);
  assert.equal((await req("GET", "/api/owner/clientes", undefined, a.auth)).status, 200);
  // O PIN global do Worker não vale mais para ninguém.
  const comEnv = setup({ FACIN_OWNER_PIN: "9999", FACIN_JWT_SECRET: "segredo-global-de-teste-123" });
  const pinGlobal = await comEnv.req("POST", "/api/owner/login", { pin: "9999" });
  assert.equal(pinGlobal.status, 401);
});

test("limite: 5 PINs errados bloqueiam o 6º, até o certo; senha e cadastro também", async () => {
  const { req } = setup();
  assert.equal((await req("POST", "/api/owner/setup", { pin: "2468" })).status, 200);
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/owner/login", { pin: "1111" }, { "cf-connecting-ip": "203.0.113.9" });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/owner/login", { pin: "2468" }, { "cf-connecting-ip": "203.0.113.10" });
  assert.equal(bloqueado.status, 429);
  assert.match(String(bloqueado.body.error), /tentativas|minuto/i);

  const loja = await criarManicure(req, "Manicure Senha");
  for (let i = 0; i < 5; i++) {
    assert.equal((await req("POST", "/api/auth/login", { email: loja.email, senha: "errada99" })).status, 401);
  }
  assert.equal((await req("POST", "/api/auth/login", { email: loja.email, senha: "senha123" })).status, 429);

  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/auth/cadastro", { email: `spam${i}@x.com`, senha: "senha123", nome_negocio: `Spam ${i}` }, { "cf-connecting-ip": "203.0.113.50" });
    assert.equal(r.status, 201);
  }
  const sexto = await req("POST", "/api/auth/cadastro", { email: "spam9@x.com", senha: "senha123", nome_negocio: "Spam 9" }, { "cf-connecting-ip": "203.0.113.50" });
  assert.equal(sexto.status, 429);
});

test("isolamento: profissional de outra manicure não entra no agendamento nem vaza o nome", async () => {
  const { req, sqlite } = setup();
  const a = await criarManicure(req, "Manicure Isola A");
  const b = await criarManicure(req, "Manicure Isola B");
  const doA = await primeiros(req, a.tenant);
  const doB = await primeiros(req, b.tenant);
  sqlite.prepare("UPDATE profissionais SET name = 'Profissional Secreta' WHERE id = ?").run(doB.profissional);
  const data = proximoDiaUtil();
  const alheia = await req("POST", `/api/public/agendamentos?tenant=${a.tenant}`, {
    nome: "Cliente A", telefone: "(81) 99999-1000", servico_id: doA.servico, profissional_id: doB.profissional,
    data, hora: "08:00", termo_aceito: true,
  });
  assert.equal(alheia.status, 400);
  const marcado = await req("POST", `/api/public/agendamentos?tenant=${a.tenant}`, {
    nome: "Cliente A", telefone: "(81) 99999-1000", servico_id: doA.servico, profissional_id: doA.profissional,
    data, hora: "08:00", termo_aceito: true,
  });
  assert.equal(marcado.status, 201, JSON.stringify(marcado.body));
  const remarcar = await req("POST", `/api/public/agendamentos/${marcado.body.identifier}/remarcar?tenant=${a.tenant}`, {
    telefone: "(81) 99999-1000", data, hora: "10:00", profissional_id: doB.profissional,
  });
  assert.equal(remarcar.status, 400);
  const salvo = sqlite.prepare("SELECT profissional_id FROM agendamentos WHERE identifier = ? AND tenant_id = ?")
    .get(marcado.body.identifier, a.tenant) as { profissional_id: number };
  assert.equal(salvo.profissional_id, doA.profissional);

  // Uma linha antiga que aponte para a profissional de B não mostra o nome dela no painel de A.
  sqlite.prepare("UPDATE agendamentos SET profissional_id = ? WHERE identifier = ? AND tenant_id = ?")
    .run(doB.profissional, marcado.body.identifier, a.tenant);
  const lista = await req("GET", "/api/owner/agendamentos", undefined, a.auth);
  assert.equal(lista.status, 200);
  assert.ok(!JSON.stringify(lista.body).includes("Profissional Secreta"), "nome da profissional de outra manicure vazou");
  const dia = await req("GET", `/api/owner/agendamentos?data=${data}`, undefined, a.auth);
  assert.ok(!JSON.stringify(dia.body).includes("Profissional Secreta"), "nome vazou na agenda do dia");
});

test("público: meus agendamentos pelo telefone não devolve observações, valores nem dados da cliente", async () => {
  const { req } = setup();
  const loja = await criarManicure(req, "Manicure Privada");
  const { servico, profissional } = await primeiros(req, loja.tenant);
  const r = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Maria Sigilo", telefone: "(81) 98888-7777", servico_id: servico, profissional_id: profissional,
    data: proximoDiaUtil(), hora: "09:00", termo_aceito: true, observacoes: "alergia a acetona",
  });
  assert.equal(r.status, 201);
  const meus = await req("GET", `/api/public/meus-agendamentos?telefone=81988887777&tenant=${loja.tenant}`);
  assert.equal(meus.status, 200);
  assert.equal(meus.body.agendamentos.length, 1);
  const texto = JSON.stringify(meus.body);
  for (const proibido of ["alergia", "Maria Sigilo", "81988887777", "observacoes", "sinal_pix", "total"]) {
    assert.ok(!texto.includes(proibido), `vazou ${proibido}`);
  }
  assert.equal(meus.body.agendamentos[0].identifier, r.body.identifier);
});

test("pix: manicure cadastrada nunca usa o Pix do Worker; usa o dela", async () => {
  const { req } = setup({
    FACIN_PIX_CHAVE: "123e4567-e89b-12d3-a456-426614174000", FACIN_PIX_NOME: "FACIN", FACIN_PIX_CIDADE: "RECIFE",
    FACIN_SUPORTE_TOKEN: "segredo-do-suporte",
  });
  const loja = await criarManicure(req, "Manicure Pix");
  // O sinal via Pix é recurso do plano pago.
  await req("POST", `/api/suporte/plano?tenant=${loja.tenant}`, { plano: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  assert.equal((await req("PUT", "/api/settings", { sinal_tipo: "fixo", sinal_valor: 10 }, loja.auth)).status, 200);
  const { servico, profissional } = await primeiros(req, loja.tenant);
  const agendar = (hora: string, telefone: string) => req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Cliente Pix", telefone, servico_id: servico, profissional_id: profissional,
    data: proximoDiaUtil(), hora, termo_aceito: true,
  });
  const semPix = await agendar("08:00", "(81) 97777-0001");
  assert.equal(semPix.status, 201, JSON.stringify(semPix.body));
  assert.equal(semPix.body.sinal_valor, 10);
  assert.equal(semPix.body.pix_payload, "", "não pode cair no Pix do Worker");
  const vitrine = await req("GET", `/api/public/loja?tenant=${loja.tenant}`);
  assert.equal(vitrine.body.pix.configurado, false);

  assert.equal((await req("PUT", "/api/settings", { pix_chave: "chave errada" }, loja.auth)).status, 400);
  const salvo = await req("PUT", "/api/settings", { pix_chave: "dona@manicurepix.com", pix_nome: "Manicure Pix", pix_cidade: "RECIFE" }, loja.auth);
  assert.equal(salvo.status, 200, JSON.stringify(salvo.body));
  const comPix = await agendar("10:00", "(81) 97777-0002");
  assert.equal(comPix.status, 201);
  assert.ok(String(comPix.body.pix_payload).includes("dona@manicurepix.com"));
  assert.ok(!String(comPix.body.pix_payload).includes("123e4567"));
});

test("identificador: agendamentos ao mesmo tempo não repetem o AGD-N (na mesma manicure e entre duas)", async () => {
  const { req } = setup();
  const a = await criarManicure(req, "Manicure Um");
  const b = await criarManicure(req, "Manicure Dois");
  const doA = await primeiros(req, a.tenant);
  const doB = await primeiros(req, b.tenant);
  const data = proximoDiaUtil();
  const pedidos = [a, a, a, b, b, b].map((loja, i) => {
    const ids = loja === a ? doA : doB;
    return req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
      nome: `Cliente ${i}`, telefone: `(81) 96666-000${i}`, servico_id: ids.servico, profissional_id: ids.profissional,
      data, hora: `${String(8 + (i % 3) * 2).padStart(2, "0")}:00`, termo_aceito: true,
    });
  });
  const respostas = await Promise.all(pedidos);
  for (const r of respostas) assert.equal(r.status, 201, JSON.stringify(r.body));
  const ids = respostas.map((r) => r.body.identifier as string);
  assert.equal(new Set(ids).size, ids.length, `identificadores repetidos: ${ids.join(", ")}`);
});

test("plano: a dona não marca o pago; só o suporte com o segredo", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const loja = await criarManicure(req, "Manicure Plano");
  const dona = await req("POST", "/api/owner/plano", { plano: "pago" }, loja.auth);
  assert.equal(dona.status, 403);
  assert.equal((await req("GET", "/api/owner/plano", undefined, loja.auth)).body.plano, "gratis");
  const semSegredo = await req("POST", `/api/suporte/plano?tenant=${loja.tenant}`, { plano: "pago" }, { "x-facin-suporte": "chute" });
  assert.equal(semSegredo.status, 401);
  const suporte = await req("POST", `/api/suporte/plano?tenant=${loja.tenant}`, { plano: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  assert.equal(suporte.status, 200);
  assert.equal((await req("GET", "/api/owner/plano", undefined, loja.auth)).body.plano, "pago");
});

test("unidade extra: e-mail de outra conta não devolve o tenant dela", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const vitima = await criarManicure(req, "Manicure Vizinha");
  const loja = await criarManicure(req, "Manicure Rede");
  await req("POST", `/api/suporte/plano?tenant=${loja.tenant}`, { plano: "pago", unidades_extras: 1 }, { "x-facin-suporte": "segredo-do-suporte" });
  const r = await req("POST", "/api/auth/tenants", { nome_negocio: "Filial", email: vitima.email }, loja.auth);
  assert.equal(r.status, 409);
  assert.ok(!JSON.stringify(r.body).includes(vitima.tenant));
});

test("endereço: troca uma vez só, leva plano e dados junto, e não troca no plano pago", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const loja = await criarManicure(req, "Manicure Endereço");
  await req("GET", "/api/owner/plano", undefined, loja.auth);
  const { servico, profissional } = await primeiros(req, loja.tenant);
  const r = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Cliente", telefone: "(81) 95555-0000", servico_id: servico, profissional_id: profissional,
    data: proximoDiaUtil(), hora: "08:00", termo_aceito: true,
  });
  assert.equal(r.status, 201);
  // Uma visita à vitrine do endereço novo pode criar linha solta: a troca não pode quebrar.
  await req("GET", "/api/public/loja?tenant=endereco-novo");
  const troca = await req("POST", "/api/auth/slug", { slug: "endereco-novo" }, loja.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  for (const tabela of ["tenant_plano", "agendamentos", "owner_auth", "configuracoes", "profissional_servicos", "tenant_contas"]) {
    const velho = sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = ?`).get(loja.tenant) as { n: number };
    assert.equal(velho.n, 0, `${tabela} ficou no endereço antigo`);
  }
  const novoAuth = { authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": "endereco-novo" };
  assert.equal((await req("GET", "/api/owner/agendamentos", undefined, novoAuth)).body.agendamentos.length, 1);
  const segunda = await req("POST", "/api/auth/slug", { slug: "outro-endereco" }, novoAuth);
  assert.equal(segunda.status, 403);

  const paga = await criarManicure(req, "Manicure Paga");
  await req("POST", `/api/suporte/plano?tenant=${paga.tenant}`, { plano: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  const noPago = await req("POST", "/api/auth/slug", { slug: "pago-novo" }, paga.auth);
  assert.equal(noPago.status, 403);

  // Piloto sem linha em `tenants` não troca de endereço.
  sqlite.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES ('default', '', 'segredo-piloto')").run();
  const { signOwnerToken } = await import("./core/cripto.ts");
  const piloto = await req("POST", "/api/auth/slug", { slug: "piloto-novo" }, { authorization: `Bearer ${await signOwnerToken("segredo-piloto", "default")}` });
  assert.equal(piloto.status, 403);
});
