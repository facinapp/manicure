import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function nextWorkday(): string {
  const d = new Date();
  do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0);
  return isoOf(d);
}

function setup() {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, FACIN_SUPORTE_TOKEN: "segredo-do-suporte" };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req };
}

async function loginAs(req: Awaited<ReturnType<typeof setup>>["req"], email: string, senha: string, nomeNegocio: string) {
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email, senha, nome_negocio: nomeNegocio }),
  });
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  return { token: cad.body.token as string, tenant: cad.body.tenant as string };
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

/** A resposta pública não traz o id da cliente; a dona vê no painel. */
async function clienteDoAgendamento(req: Awaited<ReturnType<typeof setup>>["req"], bookingId: number): Promise<number> {
  const r = await req(`/api/owner/agendamentos/${bookingId}`);
  return r.body.cliente_id as number;
}

test("fase3: cadastro cria tenant com seed próprio e slug único; login por e-mail e senha", async () => {
  const { req } = setup();
  const { token, tenant } = await loginAs(req, "dona@unhasflor.com", "senha123", "Unhas da Flor");
  assert.equal(tenant, "unhas-da-flor");
  const servicos = await req(`/api/public/servicos?tenant=${tenant}`, undefined, auth(token));
  assert.equal(servicos.body.servicos.length, 8);
  const piloto = await req("/api/public/servicos");
  assert.equal(piloto.body.servicos.length, 8);
  const dupe = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "dona@unhasflor.com", senha: "outra123", nome_negocio: "Outro" }),
  });
  assert.equal(dupe.res.status, 409);
  const login = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@unhasflor.com", senha: "senha123" }),
  });
  assert.equal(login.res.status, 200);
  assert.equal(login.body.tenant, "unhas-da-flor");
  const wrong = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@unhasflor.com", senha: "errada" }),
  });
  assert.equal(wrong.res.status, 401);
});

test("fase3: trocar o slug move o tenant sem perder os dados", async () => {
  const { req } = setup();
  const { token, tenant } = await loginAs(req, "dona@unhasflor.com", "senha123", "Unhas da Flor");
  const servicosTenant = await req(`/api/public/servicos?tenant=${tenant}`);
  const servicoId = (servicosTenant.body.servicos.find((a: any) => a.name === "Mão") as any).id as number;
  const profsTenant = await req(`/api/public/profissionais?tenant=${tenant}&servico_id=${servicoId}`);
  const profissionalId = (profsTenant.body.profissionais.find((p: any) => p.name === "Juliana Rocha") as any).id as number;
  const booked = await req("/api/public/agendamentos?tenant=unhas-da-flor", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente", telefone: "(81) 99999-1111", servico_id: servicoId, profissional_id: profissionalId,
      data: nextWorkday(), hora: "08:00", termo_aceito: true,
    }),
  }, auth(token));
  assert.equal(booked.res.status, 201);
  const slug = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "unhas-flor" }),
  }, { ...auth(token), "x-facin-tenant": tenant });
  assert.equal(slug.res.status, 200);
  assert.equal(slug.body.tenant, "unhas-flor");
  const meu = await req(`/api/public/agendamentos/${booked.body.identifier}/consultar?tenant=unhas-flor`, {
    method: "POST", body: JSON.stringify({ telefone: "(81) 99999-1111" }),
  });
  assert.equal(meu.res.status, 200);
  assert.equal(meu.body.agendamento.identifier, booked.body.identifier);
  const stale = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "default" }),
  }, { ...auth(token), "x-facin-tenant": "unhas-flor" });
  assert.equal(stale.res.status, 401);
  const relogin = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@unhasflor.com", senha: "senha123" }),
  });
  assert.equal(relogin.res.status, 200);
  assert.equal(relogin.body.tenant, "unhas-flor");
  const bad = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "default" }),
  }, { ...auth(relogin.body.token as string), "x-facin-tenant": "unhas-flor" });
  assert.equal(bad.res.status, 400);
});

test("fase3: pacote dá crédito — pelo painel custa R$ 0 e gasta 1 crédito; pelo link a dona desconta", async () => {
  const { req } = setup();
  const plano = await req("/api/suporte/plano", {
    method: "POST",
    body: JSON.stringify({ plano: "pago" }),
  }, { "x-facin-suporte": "segredo-do-suporte" });
  assert.equal(plano.res.status, 200);
  const date = nextWorkday();
  const booked = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Pacote", telefone: "(81) 99999-2222", servico_id: 1, profissional_id: 1,
      data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(booked.res.status, 201);
  const clienteId = await clienteDoAgendamento(req, booked.body.booking.id as number);
  const compra = await req(`/api/owner/clientes/${clienteId}/pacote`, {
    method: "POST",
    body: JSON.stringify({ pacote_id: 1, forma_pagamento: "pix" }),
  });
  assert.equal(compra.res.status, 201);
  // Pelo link público o pacote não é gasto: sai avulso, com o preço.
  const peloLink = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Pacote", telefone: "(81) 99999-2222", servico_id: 1, profissional_id: 1,
      data: date, hora: "09:30", termo_aceito: true,
    }),
  });
  assert.equal(peloLink.res.status, 201);
  assert.equal(peloLink.body.credito_origem, undefined);
  assert.ok(peloLink.body.total > 0);
  assert.equal((await req(`/api/owner/clientes/${clienteId}/pacotes`)).body.pacotes[0].creditos_restantes, 4);
  // A dona desconta no painel, uma vez só.
  const desconto = await req(`/api/owner/agendamentos/${peloLink.body.booking.id}/usar-pacote`, { method: "POST" });
  assert.equal(desconto.res.status, 200, JSON.stringify(desconto.body));
  assert.equal((await req(`/api/owner/agendamentos/${peloLink.body.booking.id}/usar-pacote`, { method: "POST" })).res.status, 409);
  const detalhe = await req(`/api/owner/agendamentos/${peloLink.body.booking.id}`);
  assert.equal(detalhe.body.credito_origem, "pacote");
  assert.equal(detalhe.body.total, 0);
  assert.equal((await req(`/api/owner/clientes/${clienteId}/pacotes`)).body.pacotes[0].creditos_restantes, 3);
  // Pelo painel, o crédito é usado direto.
  const comPacote = await req("/api/owner/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Pacote", telefone: "(81) 99999-2222", servico_id: 1, profissional_id: 1,
      data: date, hora: "11:00",
    }),
  });
  assert.equal(comPacote.res.status, 201, JSON.stringify(comPacote.body));
  assert.equal((await req(`/api/owner/clientes/${clienteId}/pacotes`)).body.pacotes[0].creditos_restantes, 2);
  const cancel = await req(`/api/owner/agendamentos/${peloLink.body.booking.id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "cancelado" }),
  });
  assert.equal(cancel.res.status, 200);
  const depois = await req(`/api/owner/clientes/${clienteId}/pacotes`);
  assert.equal(depois.body.pacotes[0].creditos_restantes, 3);
});

test("fase3: sinal fixo sem Pix configurado fica isento; com sinal, a fila é gerada", async () => {
  const { req } = setup();
  const plano = await req("/api/suporte/plano", {
    method: "POST",
    body: JSON.stringify({ plano: "pago" }),
  }, { "x-facin-suporte": "segredo-do-suporte" });
  assert.equal(plano.res.status, 200);
  await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ sinal_tipo: "fixo", sinal_valor: 10 }),
  });
  const date = nextWorkday();
  const booked = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Sinal", telefone: "(81) 99999-4444", servico_id: 1, profissional_id: 1,
      data: date, hora: "08:00", termo_aceito: true,
    }),
  });
  assert.equal(booked.res.status, 201);
  assert.equal(booked.body.sinal_valor, 10);
  assert.equal(booked.body.booking.sinal_status, "isento");
  assert.equal(booked.body.pix_payload, "");
  const fila = await req("/api/lembretes");
  assert.equal(fila.body.fila.length, 3);
  assert.equal(fila.body.fila.filter((f: any) => f.tipo === "confirmacao").length, 1);
  assert.equal(fila.body.fila.filter((f: any) => f.tipo === "lembrete").length, 2);
  assert.ok(fila.body.fila[0].whatsapp_link.startsWith("https://wa.me/55"));
  const gerar = await req("/api/lembretes/gerar", {
    method: "POST",
    body: JSON.stringify({ agendamento_id: booked.body.booking.id }),
  });
  assert.equal(gerar.body.total, 3);
  const fila2 = await req("/api/lembretes");
  assert.equal(fila2.body.fila.length, 3);
  const conf = fila.body.fila.find((f: any) => f.tipo === "confirmacao");
  const enviado = await req(`/api/lembretes/${conf.id}/enviado`, { method: "POST" });
  assert.equal(enviado.res.status, 200);
  const detalhe = await req(`/api/owner/agendamentos/${booked.body.booking.id}`);
  assert.equal(detalhe.body.status, "confirmado");
});

test("fase3: opt-out de WhatsApp não gera fila; retorno lista quem sumiu", async () => {
  const { req } = setup();
  const plano = await req("/api/suporte/plano", {
    method: "POST",
    body: JSON.stringify({ plano: "pago" }),
  }, { "x-facin-suporte": "segredo-do-suporte" });
  assert.equal(plano.res.status, 200);
  const booked = await req("/api/public/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Sumida", telefone: "(81) 99999-5555", servico_id: 1, profissional_id: 1,
      data: nextWorkday(), hora: "08:00", termo_aceito: true,
    }),
  });
  const bookingId = booked.body.booking.id as number;
  const clienteId = await clienteDoAgendamento(req, bookingId);
  await req(`/api/owner/clientes/${clienteId}/opt-out`, {
    method: "POST", body: JSON.stringify({ nao_receber_whatsapp: true }),
  });
  const gerar = await req("/api/lembretes/gerar", {
    method: "POST", body: JSON.stringify({ agendamento_id: bookingId }),
  });
  assert.equal(gerar.body.total, 0);
  await req(`/api/owner/agendamentos/${bookingId}/status`, { method: "PATCH", body: JSON.stringify({ status: "confirmado" }) });
  await req(`/api/owner/agendamentos/${bookingId}/status`, { method: "PATCH", body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }) });
  const retorno = await req("/api/retencao/retorno");
  assert.equal(retorno.body.lista.length, 0);
  await req(`/api/owner/clientes/${clienteId}/opt-out`, {
    method: "POST", body: JSON.stringify({ nao_receber_whatsapp: false }),
  });
  const retorno2 = await req("/api/retencao/retorno");
  assert.equal(retorno2.body.lista.length, 0);
});

test("fase3: vitrine /p/<slug> é pública e isolada por tenant", async () => {
  const { req } = setup();
  const { tenant } = await loginAs(req, "dona@unhasflor.com", "senha123", "Unhas da Flor");
  const loja = await req(`/api/public/loja?tenant=${tenant}`);
  assert.equal(loja.res.status, 200);
  assert.equal(loja.body.tenant, tenant);
  const servicos = await req(`/api/public/servicos?tenant=${tenant}`);
  assert.equal(servicos.body.servicos.length, 8);
  const authCfg = await req("/api/public/auth-config");
  assert.equal(authCfg.body.google, true);
  assert.equal(authCfg.body.pin, true);
});
