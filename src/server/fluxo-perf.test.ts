/**
 * Fluxo principal e desempenho: cadastro -> painel; público por tenant;
 * disponibilidade abaixo de 2s.
 */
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

test("fluxo: cadastro, painel, agendamento público, cancelamento e ações do dono", async () => {
  const { req } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({
      email: "fluxo@unhas.com",
      senha: "senha123",
      nome_negocio: "Unhas Fluxo",
    }),
  });
  assert.equal(cad.res.status, 201);
  const { token, tenant } = cad.body;
  const headers = { authorization: `Bearer ${token}`, "x-facin-tenant": tenant };

  const resumo = await req("/api/owner/resumo", undefined, headers);
  assert.equal(resumo.res.status, 200);

  const servicos = await req(`/api/public/servicos?tenant=${tenant}`);
  assert.equal(servicos.res.status, 200);
  assert.ok(servicos.body.servicos.length > 0);
  const servicoId = servicos.body.servicos[0].id as number;

  const profs = await req(`/api/public/profissionais?tenant=${tenant}&servico_id=${servicoId}`);
  assert.ok(profs.body.profissionais.length > 0);
  const profissionalId = profs.body.profissionais[0].id as number;

  const date = nextWorkday();
  const t0 = Date.now();
  const disp = await req(
    `/api/public/disponibilidade?tenant=${tenant}&servico_id=${servicoId}&profissional_id=${profissionalId}&data=${date}`,
  );
  const elapsed = Date.now() - t0;
  assert.equal(disp.res.status, 200, JSON.stringify(disp.body));
  assert.ok(elapsed < 2000, `disponibilidade demorou ${elapsed}ms`);
  assert.ok((disp.body.horarios as unknown[]).length > 0);
  const hora = (disp.body.horarios as Array<{ hora: string }>)[0].hora;

  const booked = await req(`/api/public/agendamentos?tenant=${tenant}`, {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Fluxo",
      telefone: "(81) 98888-7777",
      servico_id: servicoId,
      profissional_id: profissionalId,
      data: date,
      hora,
      termo_aceito: true,
    }),
  });
  assert.equal(booked.res.status, 201, JSON.stringify(booked.body));
  const identifier = booked.body.identifier as string;
  const bookingId = booked.body.booking.id as number;

  const meu = await req(`/api/public/agendamentos/${identifier}/consultar?tenant=${tenant}`, {
    method: "POST", body: JSON.stringify({ telefone: "(81) 98888-7777" }),
  });
  assert.equal(meu.res.status, 200);
  assert.equal(meu.body.agendamento.identifier, identifier);

  const confirm = await req(`/api/owner/agendamentos/${bookingId}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "confirmado" }),
  }, headers);
  assert.equal(confirm.res.status, 200);

  const cancel = await req(`/api/public/agendamentos/${identifier}/cancelar?tenant=${tenant}`, {
    method: "POST",
    body: JSON.stringify({ telefone: "(81) 98888-7777" }),
  });
  assert.equal(cancel.res.status, 200);

  const depois = await req(`/api/owner/agendamentos/${bookingId}`, undefined, headers);
  assert.equal(depois.body.status, "cancelado");
});
