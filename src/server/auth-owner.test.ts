/**
 * Correção 1: o token da conta valida na guarda do dono.
 * (a) cadastro -> rota do dono 200
 * (b) login -> rota do dono 200
 * (c) token do tenant A não acessa dados do tenant B
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";

function setup() {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(
      path,
      { ...init, headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) } },
      env,
    );
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req };
}

const authHeaders = (token: string, tenant: string) => ({
  authorization: `Bearer ${token}`,
  "x-facin-tenant": tenant,
});

test("auth-owner: cadastro devolve token que acessa rota do dono com 200", async () => {
  const { req } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "dona@unhasflor.com",
      senha: "senha123",
      nome_negocio: "Unhas da Flor",
    }),
  });
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  assert.ok(cad.body.token);
  assert.equal(cad.body.tenant, "unhas-da-flor");

  const me = await req("/api/owner/me", undefined, authHeaders(cad.body.token, cad.body.tenant));
  assert.equal(me.res.status, 200, JSON.stringify(me.body));
  assert.equal(me.body.tenant, "unhas-da-flor");

  const resumo = await req(
    "/api/owner/resumo",
    undefined,
    authHeaders(cad.body.token, cad.body.tenant),
  );
  assert.equal(resumo.res.status, 200, JSON.stringify(resumo.body));
  assert.equal(resumo.body.shopName, "Unhas da Flor");

  const settings = await req(
    "/api/settings",
    undefined,
    authHeaders(cad.body.token, cad.body.tenant),
  );
  assert.equal(settings.res.status, 200, JSON.stringify(settings.body));
  assert.equal(settings.body.nome, "Unhas da Flor");
});

test("auth-owner: login devolve token que acessa rota do dono com 200", async () => {
  const { req } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "dona@nailart.com",
      senha: "senha456",
      nome_negocio: "Nail Art Studio",
    }),
  });
  assert.equal(cad.res.status, 201);

  const login = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@nailart.com", senha: "senha456" }),
  });
  assert.equal(login.res.status, 200, JSON.stringify(login.body));
  assert.ok(login.body.token);
  assert.equal(login.body.tenant, "nail-art-studio");

  const me = await req(
    "/api/owner/me",
    undefined,
    authHeaders(login.body.token, login.body.tenant),
  );
  assert.equal(me.res.status, 200, JSON.stringify(me.body));
  assert.equal(me.body.tenant, "nail-art-studio");
});

test("auth-owner: token do tenant A não acessa dados do tenant B", async () => {
  const { req } = setup();
  const a = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "a@flor.com",
      senha: "senha123",
      nome_negocio: "Studio A Flor",
    }),
  });
  const b = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "b@rosa.com",
      senha: "senha123",
      nome_negocio: "Studio B Rosa",
    }),
  });
  assert.equal(a.res.status, 201);
  assert.equal(b.res.status, 201);
  assert.notEqual(a.body.tenant, b.body.tenant);

  // Token A com header do tenant B: a guarda rejeita (tenant do token ≠ pedido).
  const cruzado = await req(
    "/api/owner/me",
    undefined,
    authHeaders(a.body.token, b.body.tenant),
  );
  assert.equal(cruzado.res.status, 401);

  // Token A no próprio tenant: vê só os serviços do A.
  const servicosA = await req(
    "/api/owner/servicos",
    undefined,
    authHeaders(a.body.token, a.body.tenant),
  );
  assert.equal(servicosA.res.status, 200);
  const idsA = new Set((servicosA.body.servicos as Array<{ id: number }>).map((s) => s.id));

  const servicosB = await req(
    "/api/owner/servicos",
    undefined,
    authHeaders(b.body.token, b.body.tenant),
  );
  assert.equal(servicosB.res.status, 200);
  const idsB = new Set((servicosB.body.servicos as Array<{ id: number }>).map((s) => s.id));
  for (const id of idsA) assert.equal(idsB.has(id), false);

  // Público do tenant A não lista itens do B.
  const pubA = await req(`/api/public/servicos?tenant=${a.body.tenant}`);
  const pubB = await req(`/api/public/servicos?tenant=${b.body.tenant}`);
  assert.equal(pubA.res.status, 200);
  assert.equal(pubB.res.status, 200);
  const pubIdsA = new Set((pubA.body.servicos as Array<{ id: number }>).map((s) => s.id));
  const pubIdsB = new Set((pubB.body.servicos as Array<{ id: number }>).map((s) => s.id));
  for (const id of pubIdsA) assert.equal(pubIdsB.has(id), false);

  // Confirmação pública rejeita serviço de outro tenant.
  const servicoA = (pubA.body.servicos as Array<{ id: number; name: string }>)[0];
  const profB = await req(`/api/public/profissionais?tenant=${b.body.tenant}`);
  const profissionalB = (profB.body.profissionais as Array<{ id: number }>)[0];
  const amanha = new Date();
  do { amanha.setDate(amanha.getDate() + 1); } while (amanha.getDay() === 0);
  const data = `${amanha.getFullYear()}-${String(amanha.getMonth() + 1).padStart(2, "0")}-${String(amanha.getDate()).padStart(2, "0")}`;
  const leak = await req(`/api/public/agendamentos?tenant=${b.body.tenant}`, {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente",
      telefone: "(81) 99999-0000",
      servico_id: servicoA.id,
      profissional_id: profissionalB.id,
      data,
      hora: "10:00",
      termo_aceito: true,
    }),
  });
  assert.equal(leak.res.status, 400);
});

test("auth-owner: landing e vitrine do tenant mostram o nome real", async () => {
  const { req } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "loja@belaunha.com",
      senha: "senha123",
      nome_negocio: "Bela Unha",
    }),
  });
  assert.equal(cad.res.status, 201);
  const loja = await req(`/api/public/loja?tenant=${cad.body.tenant}`);
  assert.equal(loja.res.status, 200);
  assert.equal(loja.body.nome, "Bela Unha");
  assert.equal(loja.body.tenant, cad.body.tenant);
  const tenantInfo = await req(`/api/public/tenant?tenant=${cad.body.tenant}`);
  assert.equal(tenantInfo.body.nome, "Bela Unha");
});
