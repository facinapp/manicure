import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";

// O primeiro PIN do piloto só sai com o segredo do suporte.
const SUPORTE = "segredo-do-suporte-de-teste";
const comSuporte = { "x-facin-suporte": SUPORTE };

function setup() {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, FACIN_SUPORTE_TOKEN: SUPORTE };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req };
}

test("fase2: status sem PIN diz que não há PIN; painel sem token é 401", async () => {
  const { req } = setup();
  const status = await req("/api/owner/status");
  assert.equal(status.res.status, 200);
  // O status aberto não diz se a manicure tem PIN.
  assert.equal(status.body.hasPin, undefined);
  // Sem PIN não há modo aberto: sem token, 401.
  const resumo = await req("/api/owner/resumo", undefined, { authorization: "" });
  assert.equal(resumo.res.status, 401);
});

test("fase2: criar PIN, segundo setup dá 409, login errado dá 401", async () => {
  const { req } = setup();
  // Sem o segredo do suporte, o setup anônimo do piloto não existe.
  const anonimo = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "123456" }) });
  assert.equal(anonimo.res.status, 404);
  const bad = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "12" }) }, comSuporte);
  assert.equal(bad.res.status, 400);
  // PIN novo tem 6 a 8 dígitos.
  const curto = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "1234" }) }, comSuporte);
  assert.equal(curto.res.status, 400);
  const created = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "123456" }) }, comSuporte);
  assert.equal(created.res.status, 200);
  const again = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "567890" }) }, comSuporte);
  assert.equal(again.res.status, 409);
  const wrong = await req("/api/owner/login", { method: "POST", body: JSON.stringify({ pin: "999999" }) });
  assert.equal(wrong.res.status, 401);
  const ok = await req("/api/owner/login", { method: "POST", body: JSON.stringify({ pin: "123456" }) });
  assert.equal(ok.res.status, 200);
  assert.ok(typeof ok.body.token === "string" && ok.body.token.split(".").length === 3);
  assert.equal(ok.body.tenant, "default");
});

test("fase2: com PIN criado, rotas da dona sem token são 401; com token, 200", async () => {
  const { req } = setup();
  await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "123456" }) }, comSuporte);
  const semToken = await req("/api/owner/resumo", undefined, { authorization: "" });
  assert.equal(semToken.res.status, 401);
  const login = await req("/api/owner/login", { method: "POST", body: JSON.stringify({ pin: "123456" }) });
  const token = login.body.token as string;
  const comToken = await req("/api/owner/resumo", undefined, { authorization: `Bearer ${token}` });
  assert.equal(comToken.res.status, 200);
  const me = await req("/api/owner/me", undefined, { authorization: `Bearer ${token}` });
  assert.equal(me.res.status, 200);
  assert.equal(me.body.tenant, "default");
  assert.equal(me.body.iss, "facin");
  const tokenErrado = await req("/api/owner/resumo", undefined, { authorization: "Bearer token.invalido.aqui" });
  assert.equal(tokenErrado.res.status, 401);
  const pub = await req("/api/public/servicos");
  assert.equal(pub.res.status, 200);
  const status = await req("/api/owner/status");
  assert.equal(status.body.hasPin, undefined);
});

test("fase2: configurações da manicure — ler, salvar, validar horários", async () => {
  const { req } = setup();
  const get = await req("/api/settings");
  assert.equal(get.res.status, 200);
  assert.equal(get.body.antecedencia_minima_min, 60);
  assert.equal(get.body.horarios["0"].aberto, false);
  assert.equal(get.body.horarios["1"].inicio, "07:00");
  const bad = await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ horarios: { "0": { aberto: true, inicio: "18:00", fim: "09:00" } } }),
  });
  assert.equal(bad.res.status, 400);
  const ok = await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({ nome: "Unhas da Flor", whatsapp: "(81) 99999-0000", retorno_dias: 21 }),
  });
  assert.equal(ok.res.status, 200);
  assert.equal(ok.body.settings.nome, "Unhas da Flor");
  assert.equal(ok.body.settings.retorno_dias, 21);
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.nome, "Unhas da Flor");
});
