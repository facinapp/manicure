import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Próximo dia útil (seg–sáb) a partir de amanhã. */
function nextWorkday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  return isoOf(d);
}

/** Próximo dia de semana (seg–sex), quando a manicure abre às 07:00. */
function nextWeekday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6);
  return isoOf(d);
}

/** Próximo domingo. */
function nextSunday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() !== 0);
  return isoOf(d);
}

function setup(envExtra: Record<string, unknown> = {}) {
  const { db } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(headers ?? {}) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { app, env, req };
}

const BOOKING = (over: Record<string, unknown> = {}) => JSON.stringify({
  nome: "Teste Cliente", telefone: "(81) 99999-8888",
  servico_id: 1, profissional_id: 1, data: nextWorkday(), hora: "08:00",
  termo_aceito: true, ...over,
});

test("API: seed do piloto carrega serviços, profissionais, produtos e pacotes", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/public/servicos");
  assert.equal(res.status, 200);
  assert.equal(body.servicos.length, 8);
  const mao = body.servicos.find((a: any) => a.name === "Mão");
  assert.equal(mao.price, 35);
  assert.equal(mao.duration, 45);
  const along = body.servicos.find((a: any) => a.name === "Alongamento em gel");
  assert.equal(along.duration, 120);
  assert.equal(along.price, 120);
  const prof = await req("/api/public/profissionais");
  assert.equal(prof.body.profissionais.length, 3);
  assert.ok(prof.body.profissionais.some((p: any) => p.name === "Juliana Rocha"));
  const pacotes = await req("/api/public/pacotes");
  assert.equal(pacotes.body.pacotes.length, 3);
  assert.equal(pacotes.body.pacotes[0].nome, "Pacote 4 mãos");
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.pix.configurado, false);
});

test("API: agendamento público cria AGD-N com termo e código", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/public/agendamentos", { method: "POST", body: BOOKING() });
  assert.equal(res.status, 201);
  assert.equal(body.identifier, "AGD-1");
  assert.equal(body.booking.status, "agendado");
  assert.equal(body.total, 35);
  assert.equal(body.booking.start_time, "08:00");
  assert.equal(body.booking.end_time, "08:45");
  assert.equal(body.sinal_valor, 0);
  assert.equal(body.pix_payload, "");
  assert.equal(body.credito_origem, "avulso");
  const meus = await req("/api/public/meus-agendamentos?telefone=(81) 99999-8888");
  assert.equal(meus.body.agendamentos.length, 1);
  assert.equal(meus.body.agendamentos[0].identifier, "AGD-1");
});

test("API: agendamento rejeita telefone sem DDD, termo não aceito e domingo fechado", async () => {
  const { req } = setup();
  const noDdd = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ telefone: "99999-8888" }) });
  assert.equal(noDdd.res.status, 400);
  const noTermo = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ termo_aceito: false }) });
  assert.equal(noTermo.res.status, 400);
  const domingo = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ data: nextSunday() }) });
  assert.equal(domingo.res.status, 400);
  assert.ok(String(domingo.body.error).includes("não abre"));
  const noServico = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ servico_id: 99 }) });
  assert.equal(noServico.res.status, 400);
});

test("API: disponibilidade lista horários; alongamento de 120 min não cabe perto do fechamento", async () => {
  const { req } = setup();
  const date = nextWeekday();
  const { res, body } = await req(`/api/public/disponibilidade?servico_id=1&profissional_id=1&data=${date}`);
  assert.equal(res.status, 200);
  assert.ok(body.horarios.some((h: any) => h.hora === "08:00"));
  assert.ok(body.horarios.some((h: any) => h.hora === "07:00"));
  assert.ok(!body.horarios.some((h: any) => h.hora === "20:30")); // 45 min não cabe antes das 21:00
  const along = await req(`/api/public/disponibilidade?servico_id=5&profissional_id=2&data=${date}`);
  assert.equal(along.res.status, 200);
  assert.ok(!along.body.horarios.some((h: any) => h.hora === "19:30")); // 120 min não cabe
  assert.ok(along.body.horarios.some((h: any) => h.hora === "08:00"));
  const sunday = await req(`/api/public/disponibilidade?servico_id=1&profissional_id=1&data=${nextSunday()}`);
  assert.deepEqual(sunday.body.horarios, []);
});

test("API: duração do serviço bloqueia horário sobreposto na mesma profissional", async () => {
  const { req } = setup();
  const date = nextWorkday();
  // Alongamento 120 min com Fernanda (profissional 2) às 08:00 → ocupa até 10:00
  const along = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Along", telefone: "(81) 99999-0001",
      servico_id: 5, profissional_id: 2, data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(along.res.status, 201);
  assert.equal(along.body.booking.end_time, "10:00");
  // Mesma profissional às 09:00 invade o alongamento
  const conflito = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Conflito", telefone: "(81) 99999-0002",
      servico_id: 4, profissional_id: 2, data: date, hora: "09:00", termo_aceito: true,
    }),
  });
  assert.equal(conflito.res.status, 400);
  assert.ok(String(conflito.body.error).includes("indisponível"));
  // Após o fim (10:00) libera
  const depois = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Depois", telefone: "(81) 99999-0003",
      servico_id: 4, profissional_id: 2, data: date, hora: "10:00", termo_aceito: true,
    }),
  });
  assert.equal(depois.res.status, 201);
  // Outra profissional no mesmo horário continua livre
  const outra = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Outra", telefone: "(81) 99999-0004",
      servico_id: 1, profissional_id: 1, data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(outra.res.status, 201);
});

test("API: filtro por tenant_id isola os dados", async () => {
  const { req } = setup();
  const created = await req("/api/public/agendamentos", { method: "POST", body: BOOKING() });
  assert.equal(created.res.status, 201);
  const mine = await req("/api/owner/agendamentos");
  assert.equal(mine.body.agendamentos.length, 1);
  const other = await req("/api/owner/agendamentos", undefined, { "x-facin-tenant": "outra-manicure" });
  assert.equal(other.body.agendamentos.length, 0);
  const svc = await req("/api/owner/servicos", {
    method: "POST",
    body: JSON.stringify({ name: "Serviço da outra", duration: 30, price: 10 }),
  }, { "x-facin-tenant": "outra-manicure" });
  assert.equal(svc.res.status, 201);
  const mineServicos = await req("/api/public/servicos");
  assert.ok(!mineServicos.body.servicos.some((a: any) => a.name === "Serviço da outra"));
});

test("API: transições de status e conclusão com comissão travada", async () => {
  const { req } = setup();
  const created = await req("/api/public/agendamentos", { method: "POST", body: BOOKING() });
  const id = created.body.booking.id as number;
  const skip = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }) });
  assert.equal(skip.res.status, 400);
  const confirm = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  assert.equal(confirm.res.status, 200);
  const noPay = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido" }) });
  assert.equal(noPay.res.status, 400);
  const done = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }) });
  assert.equal(done.res.status, 200);
  assert.equal(done.body.booking.status, "concluido");
  // Juliana tem 40% de comissão sobre R$ 35 = R$ 14,00
  assert.equal(done.body.booking.comissao_valor, 14);
  assert.equal(done.body.booking.forma_pagamento, "pix");
  const back = await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  assert.equal(back.res.status, 400);
});

test("API: venda de produto baixa o estoque, nunca negativo", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-do-suporte" });
  const plano = await req("/api/suporte/plano", {
    method: "POST",
    body: JSON.stringify({ plano: "pago" }),
  }, { "x-facin-suporte": "segredo-do-suporte" });
  assert.equal(plano.res.status, 200);
  const created = await req("/api/public/agendamentos", { method: "POST", body: BOOKING() });
  const id = created.body.booking.id as number;
  const tooMuch = await req(`/api/owner/agendamentos/${id}/produtos`, { method: "POST", body: JSON.stringify({ produto_id: 1, quantidade: 25, forma_pagamento: "pix" }) });
  assert.equal(tooMuch.res.status, 409);
  const ok = await req(`/api/owner/agendamentos/${id}/produtos`, { method: "POST", body: JSON.stringify({ produto_id: 1, quantidade: 2, forma_pagamento: "pix" }) });
  assert.equal(ok.res.status, 201);
  const produtos = await req("/api/owner/produtos");
  assert.equal(produtos.body.produtos.find((p: any) => p.id === 1).stock, 22);
  const detalhe = await req(`/api/owner/agendamentos/${id}`);
  assert.equal(detalhe.body.produtos.length, 1);
  assert.equal(detalhe.body.produtos[0].quantidade, 2);
});

test("API: caixa do dia soma serviços concluídos por forma de pagamento", async () => {
  const { req } = setup();
  const date = nextWorkday();
  const created = await req("/api/public/agendamentos", { method: "POST", body: BOOKING({ data: date }) });
  const id = created.body.booking.id as number;
  await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  const before = await req(`/api/owner/caixa?data=${date}`);
  assert.equal(before.body.total, 0);
  await req(`/api/owner/agendamentos/${id}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }) });
  const after = await req(`/api/owner/caixa?data=${date}`);
  assert.equal(after.body.total, 35);
  assert.equal(after.body.por_forma.pix, 35);
  assert.equal(after.body.comissao_por_profissional[0].comissao, 14);
  assert.equal(after.body.comissao_por_profissional[0].profissional_name, "Juliana Rocha");
  const resumo = await req(`/api/owner/resumo?data=${date}`);
  assert.equal(resumo.body.total, 1);
  assert.equal(resumo.body.receita, 35);
});

test("API: privacidade e health respondem", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/health");
  assert.equal(res.status, 200);
  assert.equal(body.app, "facin-manicure");
  const priv = await req("/privacidade");
  assert.equal(priv.res.status, 200);
});

test("guarda: com AUD placeholder, /api/owner/* segue em modo piloto aberto", async () => {
  const { req } = setup({
    CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com",
    CF_ACCESS_AUD: "PREENCHER_APOS_ACCESS",
  });
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 200);
  const pub = await req("/api/public/servicos");
  assert.equal(pub.res.status, 200);
});

test("guarda: com Access configurado, /api/owner/* sem JWT é 401; rotas públicas seguem 200", async () => {
  const { req } = setup({
    CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com",
    CF_ACCESS_AUD: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2",
  });
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 401);
  const caixa = await req("/api/owner/caixa");
  assert.equal(caixa.res.status, 401);
  const pub = await req("/api/public/servicos");
  assert.equal(pub.res.status, 200);
  assert.equal(pub.body.servicos.length, 8);
  const health = await req("/api/health");
  assert.equal(health.res.status, 200);
});

test("guarda: sem Access configurado, rotas da dona seguem em modo piloto aberto", async () => {
  const { req } = setup();
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 200);
  const produtos = await req("/api/owner/produtos");
  assert.equal(produtos.res.status, 200);
});
