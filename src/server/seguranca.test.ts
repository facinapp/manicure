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

function setup(envExtra: Record<string, unknown> = {}, opcoes: { lento?: boolean } = {}) {
  const { db: banco, sqlite } = makeTestDb();
  // `lento`: cada consulta espera um tique antes de rodar, como no D1 (rede).
  // Pedidos em paralelo se intercalam entre a leitura e a gravação, e as
  // corridas aparecem nos testes.
  const tique = () => new Promise((r) => setTimeout(r, 1));
  const db = opcoes.lento
    ? {
      ...banco,
      all: async (...a: Parameters<typeof banco.all>) => { await tique(); return banco.all(...a); },
      get: async (...a: Parameters<typeof banco.get>) => { await tique(); return banco.get(...a); },
      run: async (...a: Parameters<typeof banco.run>) => { await tique(); return banco.run(...a); },
    }
    : banco;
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

const SUPORTE = "segredo-do-suporte-de-teste";
const comSuporte = { "x-facin-suporte": SUPORTE };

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
  const ataque = await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(ataque.status, 404);
  const row = sqlite.prepare("SELECT pin_hash FROM owner_auth WHERE tenant_id = ?").get(vitima.tenant) as { pin_hash: string };
  assert.equal(row.pin_hash, "", "o PIN da manicure foi sobrescrito sem login");
  const login = await req("POST", "/api/owner/login", { pin: "1234" }, { "x-facin-tenant": vitima.tenant });
  assert.equal(login.status, 401);
  // Com outra conta já criada, o piloto `default` também não cria PIN sem token.
  const piloto = await req("POST", "/api/owner/setup", { pin: "1234" });
  assert.equal(piloto.status, 404);
  // Logada na conta, a dona cria o PIN dela (6 a 8 dígitos).
  const curto = await req("POST", "/api/owner/setup", { pin: "5678" }, vitima.auth);
  assert.equal(curto.status, 400);
  const daConta = await req("POST", "/api/owner/setup", { pin: "567890" }, vitima.auth);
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
  const { req } = setup({ FACIN_SUPORTE_TOKEN: SUPORTE });
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246810" }, comSuporte)).status, 200);
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/owner/login", { pin: "111111" }, { "cf-connecting-ip": "203.0.113.9" });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/owner/login", { pin: "246810" }, { "cf-connecting-ip": "203.0.113.10" });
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

test("público: sem lista pelo telefone; consulta e cancelamento pedem código E telefone, sem dados da cliente", async () => {
  const { req } = setup();
  const loja = await criarManicure(req, "Manicure Privada");
  const { servico, profissional } = await primeiros(req, loja.tenant);
  const r = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Maria Sigilo", telefone: "(81) 98888-7777", servico_id: servico, profissional_id: profissional,
    data: proximoDiaUtil(), hora: "09:00", termo_aceito: true, observacoes: "alergia a acetona",
  });
  assert.equal(r.status, 201);
  // Só com o telefone não sai nada: a rota de lista não existe mais.
  const lista = await req("GET", `/api/public/meus-agendamentos?telefone=81988887777&tenant=${loja.tenant}`);
  assert.equal(lista.status, 404);
  assert.ok(!JSON.stringify(lista.body).includes(r.body.identifier));
  // Código certo com telefone de outra pessoa (ou o inverso) não acha nem cancela.
  const outroTel = await req("POST", `/api/public/agendamentos/${r.body.identifier}/consultar?tenant=${loja.tenant}`, { telefone: "(81) 91111-2222" });
  assert.equal(outroTel.status, 404);
  const cancelaAlheio = await req("POST", `/api/public/agendamentos/${r.body.identifier}/cancelar?tenant=${loja.tenant}`, { telefone: "(81) 91111-2222" });
  assert.equal(cancelaAlheio.status, 404);
  const meu = await req("POST", `/api/public/agendamentos/${r.body.identifier}/consultar?tenant=${loja.tenant}`, { telefone: "(81) 98888-7777" });
  assert.equal(meu.status, 200);
  assert.equal(meu.body.agendamento.identifier, r.body.identifier);
  const texto = JSON.stringify(meu.body);
  for (const proibido of ["alergia", "Maria Sigilo", "81988887777", "observacoes", "sinal_pix", "total", "cliente_id"]) {
    assert.ok(!texto.includes(proibido), `vazou ${proibido}`);
  }
  assert.ok(!JSON.stringify(r.body).includes("cliente_id"), "a resposta do agendamento não traz o id da cliente");
});

test("público: telefone de uma cliente existente não troca o nome dela nem gasta o pacote", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const loja = await criarManicure(req, "Manicure Pacote");
  await req("POST", `/api/suporte/plano?tenant=${loja.tenant}`, { plano: "pago" }, { "x-facin-suporte": "segredo-do-suporte" });
  const cliente = await req("POST", "/api/owner/clientes", { name: "Cliente Real", phone: "81944443333" }, loja.auth);
  assert.equal(cliente.status, 201);
  const pacote = (sqlite.prepare("SELECT id FROM pacotes WHERE tenant_id = ? LIMIT 1").get(loja.tenant) as { id: number }).id;
  assert.equal((await req("POST", `/api/owner/clientes/${cliente.body.id}/pacote`, { pacote_id: pacote, forma_pagamento: "pix" }, loja.auth)).status, 201);
  const antes = (sqlite.prepare("SELECT creditos_restantes as n FROM pacotes_clientes WHERE tenant_id = ?").get(loja.tenant) as { n: number }).n;
  const { servico, profissional } = await primeiros(req, loja.tenant);
  const trote = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Trote", telefone: "(81) 94444-3333", servico_id: servico, profissional_id: profissional,
    data: proximoDiaUtil(), hora: "08:00", termo_aceito: true,
  });
  assert.equal(trote.status, 201, JSON.stringify(trote.body));
  assert.ok(!JSON.stringify(trote.body).includes("pacote"), "a resposta revela que o telefone tem pacote");
  const depois = (sqlite.prepare("SELECT creditos_restantes as n FROM pacotes_clientes WHERE tenant_id = ?").get(loja.tenant) as { n: number }).n;
  assert.equal(depois, antes, "o pacote da cliente foi gasto por um anônimo");
  const nome = (sqlite.prepare("SELECT name FROM clientes WHERE id = ?").get(cliente.body.id) as { name: string }).name;
  assert.equal(nome, "Cliente Real");
});

/** `n` dias úteis diferentes, a partir de amanhã. */
function diasUteis(n: number): string[] {
  const out: string[] = [];
  for (let d = 1; out.length < n; d++) {
    const dia = proximoDiaUtil(d);
    if (!out.includes(dia)) out.push(dia);
  }
  return out;
}

test("limite: agendar pelo link tem teto de 30 por IP em cada manicure; consulta 20 por IP em cada manicure", async () => {
  const { req } = setup();
  const loja = await criarManicure(req, "Manicure Lotada");
  const { servico, profissional } = await primeiros(req, loja.tenant);
  // O primeiro serviço (Alongamento em gel) dura 2 h: horários de 2 em 2 h.
  const dias = diasUteis(5);
  const agendar = (i: number, ip: string) => req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: `Cliente ${i}`, telefone: `(81) 955${String(i).padStart(2, "0")}-0000`, servico_id: servico, profissional_id: profissional,
    data: dias[Math.floor(i / 7)], hora: `${String(7 + 2 * (i % 7)).padStart(2, "0")}:00`, termo_aceito: true,
  }, { "cf-connecting-ip": ip });
  const rajada = await Promise.all(Array.from({ length: 35 }, (_, i) => agendar(i, "203.0.113.77")));
  const criados = rajada.filter((r) => r.status === 201).length;
  assert.ok(criados <= 30, `${criados} agendamentos do mesmo IP passaram`);
  assert.ok(criados >= 25, `só ${criados} passaram: o limite está apertado demais`);
  assert.ok(rajada.some((r) => r.status === 429));
  // Outro IP segue agendando: não existe trava da manicure inteira.
  const outroIp = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Cliente Outro IP", telefone: "(81) 95599-0000", servico_id: servico, profissional_id: profissional,
    data: proximoDiaUtil(8), hora: "08:00", termo_aceito: true,
  }, { "cf-connecting-ip": "203.0.113.78" });
  assert.equal(outroIp.status, 201, JSON.stringify(outroIp.body));

  // Consulta: 20 por IP em CADA manicure (a chave tem a manicure).
  const outra = await criarManicure(req, "Manicure Vizinha");
  const consultas = await Promise.all(Array.from({ length: 25 }, () =>
    req("POST", `/api/public/agendamentos/AGD-1-AAAAAA/consultar?tenant=${loja.tenant}`, { telefone: "(81) 90000-0000" }, { "cf-connecting-ip": "203.0.113.90" })));
  assert.ok(consultas.filter((r) => r.status !== 429).length <= 20);
  const cancelar = await req("POST", `/api/public/agendamentos/AGD-1-AAAAAA/cancelar?tenant=${loja.tenant}`, { telefone: "(81) 90000-0000" }, { "cf-connecting-ip": "203.0.113.90" });
  assert.equal(cancelar.status, 429);
  const naVizinha = await req("POST", `/api/public/agendamentos/AGD-1-AAAAAA/consultar?tenant=${outra.tenant}`, { telefone: "(81) 90000-0000" }, { "cf-connecting-ip": "203.0.113.90" });
  assert.equal(naVizinha.status, 404, "o bloqueio de consulta de uma manicure travou a outra");
});

test("limite: erro de formulário no link público não conta para o teto de agendamentos", async () => {
  const { req } = setup();
  const loja = await criarManicure(req, "Manicure Formulario");
  const { servico, profissional } = await primeiros(req, loja.tenant);
  const corpo = (extra: Record<string, unknown>) => ({
    nome: "Cliente Distraída", telefone: "(81) 95444-0000", servico_id: servico, profissional_id: profissional,
    data: proximoDiaUtil(), hora: "09:00", termo_aceito: true, ...extra,
  });
  for (let i = 0; i < 35; i++) {
    const errado = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, corpo({ termo_aceito: false }), { "cf-connecting-ip": "203.0.113.66" });
    assert.equal(errado.status, 400);
  }
  const certo = await req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, corpo({}), { "cf-connecting-ip": "203.0.113.66" });
  assert.equal(certo.status, 201, JSON.stringify(certo.body));
});

test("público: manicure que não existe dá 404 e não cria linha de plano nem de uso", async () => {
  const { req, sqlite } = setup();
  for (const rota of ["/api/public/loja", "/api/public/servicos", "/api/public/disponibilidade?servico_id=1&data=2030-01-02"]) {
    const sep = rota.includes("?") ? "&" : "?";
    const r = await req("GET", `${rota}${sep}tenant=loja-inventada`);
    assert.equal(r.status, 404, rota);
  }
  const ag = await req("POST", "/api/public/agendamentos?tenant=loja-inventada", { nome: "X", telefone: "(81) 90000-1111" });
  assert.equal(ag.status, 404);
  for (const tabela of ["tenant_plano", "uso_mensal", "clientes", "configuracoes"]) {
    const n = (sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = 'loja-inventada'`).get() as { n: number }).n;
    assert.equal(n, 0, `${tabela} ganhou linha`);
  }
  // O piloto segue aberto.
  assert.equal((await req("GET", "/api/public/loja")).status, 200);
});

test("limite: 30 PINs errados em paralelo não passam de 5 tentativas", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: SUPORTE });
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246810" }, comSuporte)).status, 200);
  const rajada = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    req("POST", "/api/owner/login", { pin: String(100000 + i) }, { "cf-connecting-ip": `203.0.113.${100 + i}` })));
  const conferidos = rajada.filter((r) => r.status !== 429).length;
  assert.ok(conferidos <= 5, `${conferidos} PINs foram conferidos`);
  // O status aberto não diz quem tem PIN.
  assert.equal((await req("GET", "/api/owner/status")).body.hasPin, undefined);
});

/** Manicure antiga: owner_auth e clientes, sem linha em `tenants` (setup de antes do cadastro). */
function criarOrfa(sqlite: ReturnType<typeof setup>["sqlite"], tenant: string) {
  sqlite.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, 'hash-antigo', ?)").run(tenant, `segredo-${tenant}`);
  sqlite.prepare("INSERT INTO clientes (tenant_id, name, phone) VALUES (?, 'Cliente da Antiga', '81933332222')").run(tenant);
  return () => ({
    segredo: (sqlite.prepare("SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?").get(tenant) as { jwt_secret: string } | undefined)?.jwt_secret,
    clientes: (sqlite.prepare("SELECT COUNT(*) as n FROM clientes WHERE tenant_id = ?").get(tenant) as { n: number }).n,
  });
}

test("endereço: troca para o endereço de uma manicure antiga sem linha em tenants dá 409 e não apaga nada", async () => {
  const { req, sqlite } = setup();
  const situacao = criarOrfa(sqlite, "studio-antigo");
  const nova = await criarManicure(req, "Manicure Nova");
  const troca = await req("POST", "/api/auth/slug", { slug: "studio-antigo" }, nova.auth);
  assert.equal(troca.status, 409, JSON.stringify(troca.body));
  assert.equal(troca.body.token, undefined);
  assert.deepEqual(situacao(), { segredo: "segredo-studio-antigo", clientes: 1 });
  // Linha solta de plano grátis (vitrine antiga) não impede a troca.
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id) VALUES ('so-plano')").run();
  const solta = await req("POST", "/api/auth/slug", { slug: "so-plano" }, nova.auth);
  assert.equal(solta.status, 200, JSON.stringify(solta.body));
});

test("cadastro: nome de uma manicure antiga sem linha em tenants não entrega o tenant nem o segredo dela", async () => {
  const { req, sqlite } = setup();
  const situacao = criarOrfa(sqlite, "bella");
  const r = await req("POST", "/api/auth/cadastro", { email: "nova@bella.com", senha: "senha123", nome_negocio: "Bella" }, { "cf-connecting-ip": "198.51.100.200" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.notEqual(r.body.tenant, "bella");
  const lerClientes = await req("GET", "/api/owner/clientes", undefined, { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": "bella" });
  assert.equal(lerClientes.status, 401);
  assert.deepEqual(situacao(), { segredo: "segredo-bella", clientes: 1 });
});

test("google: e-mail que já tem conta com senha não entra nem é ligado pelo Google", async (t) => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email: "dona-real@gmail.com", sub: "google-sub-dona", name: "Dona",
  }), { status: 200 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  // Alguém pré-cadastrou o e-mail da dona com uma senha.
  const pre = await req("POST", "/api/auth/cadastro", { email: "dona-real@gmail.com", senha: "senha-do-atacante", nome_negocio: "Armadilha" }, { "cf-connecting-ip": "198.51.100.201" });
  assert.equal(pre.status, 201);
  const g = await req("POST", "/api/auth/google", { id_token: "token-do-google" });
  assert.equal(g.status, 409);
  assert.equal(g.body.token, undefined);
  const conta = sqlite.prepare("SELECT google_sub FROM tenant_contas WHERE email = 'dona-real@gmail.com'").get() as { google_sub: string };
  assert.equal(conta.google_sub, "");
  // Conta sem senha e sem Google (antiga) é ligada; depois entra pelo google_sub.
  sqlite.prepare("UPDATE tenant_contas SET senha_hash = '' WHERE email = 'dona-real@gmail.com'").run();
  const liga = await req("POST", "/api/auth/google", { id_token: "token-do-google" });
  assert.equal(liga.status, 200, JSON.stringify(liga.body));
  assert.equal(liga.body.tenant, pre.body.tenant);
});

test("plano: pago do thelinkpays volta ao grátis sem a dona abrir a tela; troca de endereço confere o thelinkpays", async (t) => {
  let planoRemoto = "free";
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const account = new URL(String(input)).searchParams.get("account") ?? "";
    return new Response(JSON.stringify({ account, plan: planoRemoto, state: null, validUntil: null, limits: null }), {
      status: 200, headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ THELINKPAYS_URL: "https://thelinkpays.test", THELINKPAYS_SECRET: `tlp_sk_seg_${Date.now()}` });
  const loja = await criarManicure(req, "Manicure Assinante");
  sqlite.prepare("INSERT OR REPLACE INTO tenant_plano (tenant_id, plano, origem) VALUES (?, 'pago', 'thelinkpays')").run(loja.tenant);
  const vitrine = await req("GET", `/api/public/loja?tenant=${loja.tenant}`);
  assert.equal(vitrine.status, 200);
  assert.equal(vitrine.body.marca_facin, true, "assinatura cancelada seguiu paga");
  assert.equal((sqlite.prepare("SELECT plano FROM tenant_plano WHERE tenant_id = ?").get(loja.tenant) as { plano: string }).plano, "gratis");

  // Pago no thelinkpays e ainda não sincronizado: a troca de endereço barra.
  planoRemoto = "paid";
  const outra = await criarManicure(req, "Manicure Recem Paga");
  const troca = await req("POST", "/api/auth/slug", { slug: "endereco-livre" }, outra.auth);
  assert.equal(troca.status, 403, JSON.stringify(troca.body));
});

test("configurações: coluna faltando (migração não aplicada) dá erro em vez de voltar ao padrão", async () => {
  const { req, sqlite } = setup();
  const loja = await criarManicure(req, "Manicure Sem Migração");
  assert.equal((await req("GET", `/api/public/loja?tenant=${loja.tenant}`)).status, 200);
  sqlite.exec("ALTER TABLE configuracoes DROP COLUMN pix_chave");
  const r = await req("GET", `/api/public/loja?tenant=${loja.tenant}`);
  assert.equal(r.status, 500);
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
  // A vitrine de um endereço que não existe responde 404 e não cria linha solta.
  assert.equal((await req("GET", "/api/public/loja?tenant=endereco-novo")).status, 404);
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

/* ---------- Rodada 3 da revisão ---------- */

function googleRespondendo(t: { after: (fn: () => void) => void }, email: string, sub: string) {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email, sub, name: "Alguém",
  }), { status: 200 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
}

test("google: id plantado na conta da vítima não entra com o Google verdadeiro de outro e-mail", async (t) => {
  // O código antigo gravava o google_sub de um token sem assinatura em
  // qualquer conta. O atacante plantou o sub dele na conta da vítima e
  // agora entra com o Google dele mesmo (token verdadeiro, outro e-mail).
  googleRespondendo(t, "atacante@gmail.com", "sub-do-atacante");
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarManicure(req, "Manicure Plantada");
  sqlite.prepare("UPDATE tenant_contas SET google_sub = 'sub-do-atacante' WHERE email = ?").run(vitima.email);
  const r = await req("POST", "/api/auth/google", { id_token: "token-verdadeiro-do-atacante" });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.token, undefined);
  assert.equal(r.body.tenant, undefined);
});

test("google: conta ligada entra quando o e-mail do Google é o da conta (maiúsculas não importam)", async (t) => {
  googleRespondendo(t, "dona.ligada@gmail.com", "sub-da-dona");
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const loja = await criarManicure(req, "Manicure Ligada");
  sqlite.prepare("UPDATE tenant_contas SET email = 'Dona.Ligada@gmail.com', google_sub = 'sub-da-dona' WHERE email = ?").run(loja.email);
  const r = await req("POST", "/api/auth/google", { id_token: "token-da-dona" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.tenant, loja.tenant);
});

test("PIN: novo tem 6 a 8 dígitos; trocar pede o PIN atual ou a senha e derruba os tokens antigos", async () => {
  const { req, sqlite } = setup();
  const loja = await criarManicure(req, "Manicure do PIN");
  const pin = (body: Record<string, unknown>, auth: Record<string, string> = loja.auth) => req("POST", "/api/owner/pin", body, auth);
  assert.equal((await pin({ pin_novo: "1234" })).status, 400);
  // Sem PIN ainda: o token basta para criar.
  const criou = await pin({ pin_novo: "135790" });
  assert.equal(criou.status, 200, JSON.stringify(criou.body));
  const tokenNovo = { authorization: `Bearer ${criou.body.token}`, "x-facin-tenant": loja.tenant };
  // O token de antes caiu (segredo girou).
  assert.equal((await req("GET", "/api/owner/resumo", undefined, loja.auth)).status, 401);
  // Com PIN criado, só o token não troca.
  assert.equal((await pin({ pin_novo: "246802" }, tokenNovo)).status, 401);
  assert.equal((await pin({ pin_novo: "246802", pin_atual: "000000" }, tokenNovo)).status, 401);
  assert.equal((await pin({ pin_novo: "246802", senha: "senha-errada" }, tokenNovo)).status, 401);
  // O setup logado também não sobrescreve o PIN.
  assert.equal((await req("POST", "/api/owner/setup", { pin: "246802" }, tokenNovo)).status, 409);
  const comPin = await pin({ pin_novo: "246802", pin_atual: "135790" }, tokenNovo);
  assert.equal(comPin.status, 200, JSON.stringify(comPin.body));
  const tokenDepois = { authorization: `Bearer ${comPin.body.token}`, "x-facin-tenant": loja.tenant };
  assert.equal((await req("GET", "/api/owner/resumo", undefined, tokenNovo)).status, 401);
  const comSenha = await pin({ pin_novo: "97531246", senha: "senha123" }, tokenDepois);
  assert.equal(comSenha.status, 200, JSON.stringify(comSenha.body));
  assert.equal((await req("POST", "/api/owner/login", { pin: "97531246" }, { "x-facin-tenant": loja.tenant })).status, 200);
  // PIN antigo de 4 dígitos (criado antes) continua entrando.
  const { hashPin } = await import("./core/cripto.ts");
  sqlite.prepare("UPDATE owner_auth SET pin_hash = ? WHERE tenant_id = ?").run(await hashPin("4321"), loja.tenant);
  assert.equal((await req("POST", "/api/owner/login", { pin: "4321" }, { "x-facin-tenant": loja.tenant })).status, 200);
});

test("setup do piloto: sem o segredo do suporte, 404; com ele, cria o primeiro PIN do default mesmo com outras manicures", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: SUPORTE });
  await criarManicure(req, "Manicure Qualquer");
  assert.equal((await req("POST", "/api/owner/setup", { pin: "112233" })).status, 404);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "112233" }, { "x-facin-suporte": "chute" })).status, 404);
  assert.equal((sqlite.prepare("SELECT COUNT(*) as n FROM owner_auth WHERE tenant_id = 'default'").get() as { n: number }).n, 0);
  // O segredo do suporte só vale para o piloto.
  assert.equal((await req("POST", "/api/owner/setup", { pin: "112233" }, { ...comSuporte, "x-facin-tenant": "outra-qualquer" })).status, 404);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "112233" }, comSuporte)).status, 200);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "445566" }, comSuporte)).status, 409);
  // Sem FACIN_SUPORTE_TOKEN no Worker, nem o header abre.
  const semSegredo = setup();
  assert.equal((await semSegredo.req("POST", "/api/owner/setup", { pin: "112233" }, { "x-facin-suporte": "" })).status, 404);
});

test("código: com o telefone da vítima e o próprio código, chutar o código dela não acha nada; código antigo só no painel", async () => {
  const { req, sqlite } = setup();
  const loja = await criarManicure(req, "Manicure Codigos");
  const { servico, profissional } = await primeiros(req, loja.tenant);
  const data = proximoDiaUtil();
  const agendar = (hora: string, telefone: string, ip: string) => req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: "Cliente", telefone, servico_id: servico, profissional_id: profissional, data, hora, termo_aceito: true,
  }, { "cf-connecting-ip": ip });
  const daVitima = await agendar("07:00", "(81) 97000-1111", "203.0.113.31");
  assert.equal(daVitima.status, 201);
  const doAtacante = await agendar("09:00", "(81) 97000-2222", "203.0.113.32");
  assert.equal(doAtacante.status, 201);
  const [prefixo, numero] = String(doAtacante.body.identifier).split("-");
  // O atacante sabe o número da vítima (o anterior), não o sufixo.
  const chutes = [`${prefixo}-${Number(numero) - 1}`, `${prefixo}-${Number(numero) - 1}-AAAAAA`, `${prefixo}-${Number(numero) - 1}-222222`];
  for (const chute of chutes) {
    const r = await req("POST", `/api/public/agendamentos/${chute}/cancelar?tenant=${loja.tenant}`, { telefone: "(81) 97000-1111" }, { "cf-connecting-ip": "203.0.113.32" });
    assert.equal(r.status, 404, chute);
  }
  const status = sqlite.prepare("SELECT status FROM agendamentos WHERE identifier = ?").get(daVitima.body.identifier) as { status: string };
  assert.equal(status.status, "agendado");
  // A vítima, com o código dela, consulta (também em minúsculas).
  const propria = await req("POST", `/api/public/agendamentos/${String(daVitima.body.identifier).toLowerCase()}/consultar?tenant=${loja.tenant}`, { telefone: "(81) 97000-1111" });
  assert.equal(propria.status, 200, JSON.stringify(propria.body));

  // Código antigo (AGD-N, sem sufixo): recusado nas rotas abertas, com aviso; a dona vê no painel.
  const cliente = sqlite.prepare("SELECT id FROM clientes WHERE tenant_id = ? AND phone = '81970001111'").get(loja.tenant) as { id: number };
  sqlite.prepare(`INSERT INTO agendamentos (tenant_id, identifier, cliente_id, servico_id, profissional_id, scheduled_date, start_time, end_time, status, total)
    VALUES (?, 'AGD-777', ?, ?, ?, ?, '15:00', '17:00', 'agendado', 120)`).run(loja.tenant, cliente.id, servico, profissional, data);
  for (const acao of ["consultar", "cancelar", "remarcar"]) {
    const r = await req("POST", `/api/public/agendamentos/AGD-777/${acao}?tenant=${loja.tenant}`, { telefone: "(81) 97000-1111", data, hora: "19:00" });
    assert.equal(r.status, 404, acao);
    assert.match(String(r.body.error), /fale com a manicure/);
  }
  const painel = await req("GET", `/api/owner/agendamentos?data=${data}`, undefined, loja.auth);
  assert.ok(painel.body.agendamentos.some((a: { identifier: string; status: string }) => a.identifier === "AGD-777" && a.status === "agendado"));
});

test("endereço antigo: depois da troca fica reservado, o cadastro não pega e o link antigo dá 404 sem criar nada", async () => {
  const { req, sqlite } = setup();
  const rosa = await criarManicure(req, "Studio Rosa");
  assert.equal(rosa.tenant, "studio-rosa");
  const troca = await req("POST", "/api/auth/slug", { slug: "rosa-nova" }, rosa.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  // Cadastro com o mesmo nome não recebe o endereço antigo.
  const copia = await criarManicure(req, "Studio Rosa");
  assert.notEqual(copia.tenant, "studio-rosa");
  // Troca de outra manicure para o endereço antigo: 409.
  assert.equal((await req("POST", "/api/auth/slug", { slug: "studio-rosa" }, copia.auth)).status, 409);
  // Link antigo: 404 com o endereço novo, e nada é criado no nome antigo.
  const loja = await req("GET", "/api/public/loja?tenant=studio-rosa");
  assert.equal(loja.status, 404);
  assert.equal(loja.body.novo_endereco, "rosa-nova");
  const s = await req("GET", "/api/public/servicos?tenant=rosa-nova");
  const p = await req("GET", `/api/public/profissionais?tenant=rosa-nova&servico_id=${s.body.servicos[0].id}`);
  const ag = await req("POST", "/api/public/agendamentos?tenant=studio-rosa", {
    nome: "Cliente do Cartão", telefone: "(81) 96000-0000", servico_id: s.body.servicos[0].id,
    profissional_id: p.body.profissionais[0].id, data: proximoDiaUtil(), hora: "09:00", termo_aceito: true,
  });
  assert.equal(ag.status, 404);
  for (const tabela of ["tenants", "clientes", "agendamentos", "tenant_plano", "uso_mensal", "owner_auth"]) {
    const n = (sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id = 'studio-rosa'`).get() as { n: number }).n;
    assert.equal(n, 0, `${tabela} ganhou linha no endereço antigo`);
  }
});

test("corrida: duas trocas de endereço ao mesmo tempo não partem a manicure em duas", async () => {
  const { req, sqlite } = setup({}, { lento: true });
  const loja = await criarManicure(req, "Manicure Dividida");
  const [a, b] = await Promise.all([
    req("POST", "/api/auth/slug", { slug: "dividida-a" }, loja.auth),
    req("POST", "/api/auth/slug", { slug: "dividida-b" }, loja.auth),
  ]);
  assert.equal([a, b].filter((r) => r.status === 200).length, 1, JSON.stringify([a, b]));
  const destino = a.status === 200 ? "dividida-a" : "dividida-b";
  const outro = destino === "dividida-a" ? "dividida-b" : "dividida-a";
  for (const tabela of ["tenants", "owner_auth", "tenant_contas", "servicos", "configuracoes"]) {
    const noOutro = (sqlite.prepare(`SELECT COUNT(*) as n FROM ${tabela} WHERE tenant_id IN (?, ?)`).get(outro, loja.tenant) as { n: number }).n;
    assert.equal(noOutro, 0, `${tabela} ficou fora de ${destino}`);
  }
});

test("corrida: o mesmo horário pedido ao mesmo tempo vira um agendamento só", async () => {
  const { req, sqlite } = setup({}, { lento: true });
  const loja = await criarManicure(req, "Manicure Concorrida");
  const { servico, profissional } = await primeiros(req, loja.tenant);
  const data = proximoDiaUtil();
  const rajada = await Promise.all(Array.from({ length: 5 }, (_, i) => req("POST", `/api/public/agendamentos?tenant=${loja.tenant}`, {
    nome: `Cliente ${i}`, telefone: `(81) 9800${i}-0000`, servico_id: servico, profissional_id: profissional, data, hora: "10:00", termo_aceito: true,
  }, { "cf-connecting-ip": `203.0.113.${40 + i}` })));
  assert.equal(rajada.filter((r) => r.status === 201).length, 1, JSON.stringify(rajada.map((r) => r.status)));
  const n = (sqlite.prepare("SELECT COUNT(*) as n FROM agendamentos WHERE tenant_id = ? AND status = 'agendado'").get(loja.tenant) as { n: number }).n;
  assert.equal(n, 1);
});

test("corrida: cancelar o mesmo horário pago com pacote várias vezes devolve o crédito uma vez", async () => {
  const { req, sqlite } = setup({}, { lento: true });
  const loja = await criarManicure(req, "Manicure Estorno");
  const { servico, profissional } = await primeiros(req, loja.tenant);
  const cliente = sqlite.prepare("INSERT INTO clientes (tenant_id, name, phone) VALUES (?, 'Cliente Pacote', '81991112222')").run(loja.tenant);
  const clienteId = Number(cliente.lastInsertRowid);
  const pacote = sqlite.prepare("SELECT id FROM pacotes WHERE tenant_id = ? LIMIT 1").get(loja.tenant) as { id: number };
  sqlite.prepare("INSERT INTO pacotes_clientes (tenant_id, cliente_id, pacote_id, creditos_restantes, valido_ate) VALUES (?, ?, ?, 2, '2999-12-31')").run(loja.tenant, clienteId, pacote.id);
  const ag = sqlite.prepare(`INSERT INTO agendamentos (tenant_id, identifier, cliente_id, servico_id, profissional_id, scheduled_date, start_time, end_time, status, total, credito_origem)
    VALUES (?, 'AGD-900-ZZZZZZ', ?, ?, ?, ?, '10:00', '12:00', 'agendado', 0, 'pacote')`).run(loja.tenant, clienteId, servico, profissional, proximoDiaUtil());
  const id = Number(ag.lastInsertRowid);
  await Promise.all(Array.from({ length: 5 }, () =>
    req("PATCH", `/api/owner/agendamentos/${id}/status`, { status: "cancelado" }, loja.auth)));
  const creditos = (sqlite.prepare("SELECT creditos_restantes as n FROM pacotes_clientes WHERE cliente_id = ?").get(clienteId) as { n: number }).n;
  assert.equal(creditos, 3, "o crédito foi devolvido mais de uma vez");
});

test("corrida: dois agendamentos do painel ao mesmo tempo não gastam o último crédito duas vezes", async () => {
  const { req, sqlite } = setup({}, { lento: true });
  const loja = await criarManicure(req, "Manicure Credito");
  const { servico, profissional } = await primeiros(req, loja.tenant);
  const cliente = sqlite.prepare("INSERT INTO clientes (tenant_id, name, phone) VALUES (?, 'Cliente Um Credito', '81993334444')").run(loja.tenant);
  const clienteId = Number(cliente.lastInsertRowid);
  const pacote = sqlite.prepare("SELECT id FROM pacotes WHERE tenant_id = ? LIMIT 1").get(loja.tenant) as { id: number };
  sqlite.prepare("INSERT INTO pacotes_clientes (tenant_id, cliente_id, pacote_id, creditos_restantes, valido_ate) VALUES (?, ?, ?, 1, '2999-12-31')").run(loja.tenant, clienteId, pacote.id);
  const data = proximoDiaUtil();
  const rajada = await Promise.all(["07:00", "09:00", "11:00", "13:00"].map((hora) => req("POST", "/api/owner/agendamentos", {
    nome: "Cliente Um Credito", telefone: "(81) 99333-4444", servico_id: servico, profissional_id: profissional, data, hora,
  }, loja.auth)));
  assert.ok(rajada.every((r) => r.status === 201), JSON.stringify(rajada.map((r) => r.body)));
  const creditos = (sqlite.prepare("SELECT creditos_restantes as n FROM pacotes_clientes WHERE cliente_id = ?").get(clienteId) as { n: number }).n;
  assert.equal(creditos, 0);
  const pagos = (sqlite.prepare("SELECT COUNT(*) as n FROM agendamentos WHERE cliente_id = ? AND credito_origem = 'pacote'").get(clienteId) as { n: number }).n;
  assert.equal(pagos, 1, "mais de um horário saiu pago pelo único crédito");
});

test("thelinkpays fora do ar: a loja paga não chama o thelinkpays a cada pedido, e a troca de endereço espera", async (t) => {
  let chamadas = 0;
  const original = globalThis.fetch;
  globalThis.fetch = (async () => { chamadas++; return new Response("{}", { status: 503 }); }) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ THELINKPAYS_URL: "https://thelinkpays.test", THELINKPAYS_SECRET: `tlp_sk_fora_${Date.now()}` });
  const loja = await criarManicure(req, "Manicure Paga Fora");
  sqlite.prepare("INSERT OR IGNORE INTO tenant_plano (tenant_id) VALUES (?)").run(loja.tenant);
  sqlite.prepare("UPDATE tenant_plano SET plano = 'pago', origem = 'thelinkpays' WHERE tenant_id = ?").run(loja.tenant);
  chamadas = 0;
  for (let i = 0; i < 5; i++) assert.equal((await req("GET", `/api/public/loja?tenant=${loja.tenant}`)).status, 200);
  assert.ok(chamadas <= 1, `${chamadas} chamadas ao thelinkpays em 5 visitas`);

  const gratis = await criarManicure(req, "Manicure Sem Conferir");
  const troca = await req("POST", "/api/auth/slug", { slug: "sem-conferir-nova" }, gratis.auth);
  assert.equal(troca.status, 503, JSON.stringify(troca.body));
  assert.equal((sqlite.prepare("SELECT COUNT(*) as n FROM tenants WHERE tenant_id = ?").get(gratis.tenant) as { n: number }).n, 1);
});
