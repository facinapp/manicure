/**
 * PLG da manicure: contador na conclusão, folga de 72h, plano pago
 * sem teto, isolamento por tenant e marca facin.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";
import { bindDatabase } from "./db.ts";
import { mesEmSaoPaulo, registrarConclusao } from "./lib/plg.ts";
import { PLG } from "./lib/plg-config.ts";

function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, FACIN_TEST_CLOCK: "1", FACIN_SUPORTE_TOKEN: SUPORTE, ...envExtra };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(
      path,
      { ...init, headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) } },
      env,
    );
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { db, req };
}

const SUPORTE = "segredo-do-suporte";
const em = (iso: string) => ({ "x-facin-agora": iso });
const hdrSuporte = (extra: Record<string, string> = {}) => ({ "x-facin-suporte": SUPORTE, ...extra });

const TETO = "2026-12-11T15:00:00.000Z";
const FOLGA = "2026-12-12T15:00:00.000Z";
const DEPOIS = "2026-12-14T16:00:00.000Z";

function booking(over: Record<string, unknown> = {}) {
  return JSON.stringify({
    nome: "Cliente Plano",
    telefone: "(81) 99999-3030",
    servico_id: 1,
    profissional_id: 1,
    data: "2026-12-14",
    hora: "08:00",
    termo_aceito: true,
    ...over,
  });
}

async function concluir(req: ReturnType<typeof setup>["req"], id: number, quando: string) {
  const confirm = await req(`/api/owner/agendamentos/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "confirmado" }),
  }, em(quando));
  assert.equal(confirm.res.status, 200, JSON.stringify(confirm.body));
  const done = await req(`/api/owner/agendamentos/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }),
  }, em(quando));
  assert.equal(done.res.status, 200, JSON.stringify(done.body));
  return done;
}

test("plg: mês de Brasília vira à meia-noite local, não em UTC", () => {
  assert.equal(mesEmSaoPaulo(new Date("2026-01-01T02:30:00.000Z")), "2025-12");
  assert.equal(mesEmSaoPaulo(new Date("2026-01-01T03:00:00.000Z")), "2026-01");
  assert.equal(PLG.tetoGratis, 30);
  assert.equal(PLG.carenciaHoras, 72);
});

test("plg: migração D1 versionada cobre plano, uso e a marca no agendamento", () => {
  const sql = readFileSync(new URL("../../migrations/0001_plg_plano.sql", import.meta.url), "utf8");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS tenant_plano/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS uso_mensal/);
  assert.match(sql, /uso_mes/);
  assert.match(sql, /gratis/);
  assert.match(sql, /pago/);
});

test("plg: contador sobe só na conclusão e uma vez por agendamento", async () => {
  const { db, req } = setup();
  await req("/api/public/servicos");
  const criado = await req("/api/public/agendamentos", { method: "POST", body: booking() }, em(TETO));
  assert.equal(criado.res.status, 201, JSON.stringify(criado.body));
  const id = criado.body.booking.id as number;

  const aposCriar = await req("/api/owner/plano", undefined, em(TETO));
  assert.equal(aposCriar.body.uso, 0);
  assert.equal(aposCriar.body.estado, "dentro");

  const confirm = await req(`/api/owner/agendamentos/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "confirmado" }),
  }, em(TETO));
  assert.equal(confirm.res.status, 200);
  const aposConfirm = await req("/api/owner/plano", undefined, em(TETO));
  assert.equal(aposConfirm.body.uso, 0);

  const done = await req(`/api/owner/agendamentos/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }),
  }, em(TETO));
  assert.equal(done.res.status, 200, JSON.stringify(done.body));
  const apos = await req("/api/owner/plano", undefined, em(TETO));
  assert.equal(apos.body.uso, 1);
  assert.equal(apos.body.teto, 30);
  assert.equal(apos.body.metrica, "agendamentos");
  assert.equal(apos.body.mes, "2026-12");

  const deNovo = await req(`/api/owner/agendamentos/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status: "concluido", forma_pagamento: "pix" }),
  }, em(TETO));
  assert.equal(deNovo.res.status, 400);
  bindDatabase(db);
  const repetido = await registrarConclusao("default", id, new Date(TETO));
  assert.equal(repetido.contou, false);
  assert.equal(repetido.uso, 1);
  const linha = await db.get<{ quantidade: number }>(
    "SELECT quantidade FROM uso_mensal WHERE tenant_id = ? AND mes = ?",
    ["default", "2026-12"],
  );
  assert.equal(linha?.quantidade, 1);
});

test("plg: virada do mês zera a contagem e a folga antiga não trava o mês novo", async () => {
  const { db, req } = setup();
  await req("/api/public/servicos");
  for (let i = 1; i <= 30; i++) {
    await db.run(
      `INSERT INTO agendamentos (tenant_id, identifier, cliente_id, servico_id, profissional_id, scheduled_date, start_time, end_time, status, uso_mes, total)
       VALUES ('default', ?, 1, 1, 1, '2027-01-04', '08:00', '08:45', 'concluido', '2027-01', 35)`,
      [`JAN-${i}`],
    );
  }
  await db.run(
    `INSERT INTO tenant_plano (tenant_id, plano, origem, carencia_inicio, carencia_mes)
     VALUES ('default', 'gratis', 'manual', '2027-01-02T12:00:00.000Z', '2027-01')`,
  );
  const janeiro = await req("/api/owner/plano", undefined, em("2027-01-20T15:00:00.000Z"));
  assert.equal(janeiro.body.uso, 30);
  assert.equal(janeiro.body.pode_criar, false);
  assert.equal(janeiro.body.estado, "bloqueado");

  const fevereiro = await req("/api/owner/plano", undefined, em("2027-02-02T15:00:00.000Z"));
  assert.equal(fevereiro.body.mes, "2027-02");
  assert.equal(fevereiro.body.uso, 0);
  assert.equal(fevereiro.body.pode_criar, true);
  assert.equal(fevereiro.body.estado, "dentro");

  const novo = await req("/api/public/agendamentos", {
    method: "POST",
    body: booking({ data: "2027-02-03", telefone: "(81) 99999-0203", hora: "09:00" }),
  }, em("2027-02-02T15:00:00.000Z"));
  assert.equal(novo.res.status, 201, JSON.stringify(novo.body));
  const ainda = await req("/api/owner/plano", undefined, em("2027-02-02T15:00:00.000Z"));
  assert.equal(ainda.body.uso, 0);
});

test("plg: teto abre 72h sem bloquear; depois só horário novo para", async () => {
  const { db, req } = setup();
  await req("/api/public/servicos");
  for (let i = 1; i <= 29; i++) {
    await db.run(
      `INSERT INTO agendamentos (tenant_id, identifier, cliente_id, servico_id, profissional_id, scheduled_date, start_time, end_time, status, uso_mes, total)
       VALUES ('default', ?, 1, 1, 1, '2026-12-01', '08:00', '08:45', 'concluido', '2026-12', 35)`,
      [`DEZ-${i}`],
    );
  }
  const antes = await req("/api/owner/plano", undefined, em(TETO));
  assert.equal(antes.body.uso, 29);
  assert.equal(antes.body.pode_criar, true);
  assert.equal(antes.body.estado, "dentro");

  const trigesimo = await req("/api/public/agendamentos", { method: "POST", body: booking() }, em(TETO));
  assert.equal(trigesimo.res.status, 201, JSON.stringify(trigesimo.body));
  await concluir(req, trigesimo.body.booking.id as number, TETO);

  const noTeto = await req("/api/owner/plano", undefined, em(TETO));
  assert.equal(noTeto.body.uso, 30);
  assert.equal(noTeto.body.estado, "carencia");
  assert.equal(noTeto.body.pode_criar, true);
  assert.equal(noTeto.body.cobranca_ativa, false);
  const inicio = Date.parse(noTeto.body.carencia_inicio);
  const fim = Date.parse(noTeto.body.carencia_fim);
  assert.equal(fim - inicio, 72 * 60 * 60 * 1000);
  assert.match(noTeto.body.aviso_painel, /72/);
  assert.doesNotMatch(noTeto.body.aviso_painel, /trial|dashboard|onboarding|micro SaaS|—/);

  const durante = await req("/api/public/agendamentos", {
    method: "POST",
    body: booking({ data: "2026-12-15", hora: "08:00", telefone: "(81) 98888-1001", nome: "Durante Folga" }),
  }, em(FOLGA));
  assert.equal(durante.res.status, 201, JSON.stringify(durante.body));
  const outro = await req("/api/public/agendamentos", {
    method: "POST",
    body: booking({ data: "2026-12-15", hora: "10:00", telefone: "(81) 98888-1002", nome: "Também Folga" }),
  }, em(FOLGA));
  assert.equal(outro.res.status, 201, JSON.stringify(outro.body));

  const leitura = await req("/api/owner/agendamentos?data=2026-12-15", undefined, em(DEPOIS));
  assert.equal(leitura.res.status, 200);
  assert.equal(leitura.body.agendamentos.length, 2);

  const caixa = await req("/api/owner/caixa?data=2026-12-15", undefined, em(DEPOIS));
  assert.equal(caixa.res.status, 200);

  await concluir(req, durante.body.booking.id as number, DEPOIS);
  const remarcado = await req(`/api/public/agendamentos/${outro.body.identifier}/remarcar`, {
    method: "POST",
    body: JSON.stringify({ telefone: "(81) 98888-1002", data: "2026-12-17", hora: "11:00" }),
  }, em(DEPOIS));
  assert.equal(remarcado.res.status, 200, JSON.stringify(remarcado.body));

  const bloqueado = await req("/api/public/agendamentos", {
    method: "POST",
    body: booking({ data: "2026-12-16", hora: "09:00", telefone: "(81) 98888-1003", nome: "Depois da Folga" }),
  }, em(DEPOIS));
  assert.equal(bloqueado.res.status, 403);
  assert.match(bloqueado.body.error, /30/);
  assert.match(bloqueado.body.error, /caixa/);
  assert.doesNotMatch(bloqueado.body.error, /trial|dashboard|—/);

  const painel = await req("/api/owner/agendamentos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Painel Bloqueado", telefone: "(81) 98888-1004", servico_id: 1, profissional_id: 1,
      data: "2026-12-16", hora: "15:00",
    }),
  }, em(DEPOIS));
  assert.equal(painel.res.status, 403);

  const loja = await req("/api/public/loja", undefined, em(DEPOIS));
  assert.equal(loja.body.aceita_horario_novo, false);
  assert.equal(loja.body.uso, undefined);
  assert.match(loja.body.aviso_agenda, /já marcados/);
});

test("plg: plano pago não bloqueia, tira a marca e não promete cobrança", async () => {
  const { req } = setup();
  await req("/api/public/servicos");
  const gratis = await req("/api/public/loja");
  assert.equal(gratis.body.marca_facin, true);
  assert.equal(gratis.body.marca_linha, "Horário marcado com o facin");

  const marcado = await req("/api/public/agendamentos", {
    method: "POST",
    body: booking({ data: "2026-12-14", telefone: "(81) 97777-0001" }),
  }, em(TETO));
  assert.equal(marcado.body.marca_facin, true);
  assert.equal(marcado.body.marca_linha, "Horário marcado com o facin");

  const pago = await req("/api/suporte/plano", {
    method: "POST",
    body: JSON.stringify({ plano: "pago", usuarios_extras: 1, unidades_extras: 0 }),
  }, hdrSuporte(em(TETO)));
  assert.equal(pago.res.status, 200, JSON.stringify(pago.body));
  assert.equal(pago.body.plano, "pago");
  assert.equal(pago.body.origem, "manual");
  assert.ok(pago.body.ativado_em);
  assert.equal(pago.body.ilimitado, true);
  assert.equal(pago.body.teto, null);
  assert.equal(pago.body.pode_criar, true);
  assert.equal(pago.body.estado, "pago");
  assert.equal(pago.body.marca_facin, false);
  assert.equal(pago.body.marca_linha, "");
  assert.equal(pago.body.cobranca_ativa, false);
  assert.equal(pago.body.limite_usuarios, 2);
  assert.match(pago.body.proposta_aviso, /sem cobrança/i);
  const valores = JSON.stringify(pago.body.proposta);
  assert.match(valores, /19,90/);
  assert.match(valores, /15,90/);
  assert.match(valores, /9,90/);
  assert.match(valores, /14,90/);
  assert.doesNotMatch(valores, /7,90/);
  assert.equal(pago.body.recursos.every((r: { liberado: boolean }) => r.liberado), true);

  const loja = await req("/api/public/loja", undefined, em(DEPOIS));
  assert.equal(loja.body.marca_facin, false);
  assert.equal(loja.body.marca_linha, "");
  assert.equal(loja.body.aceita_horario_novo, true);

  const livre = await req("/api/public/agendamentos", {
    method: "POST",
    body: booking({ data: "2026-12-16", hora: "09:00", telefone: "(81) 97777-0002", nome: "Plano Pago" }),
  }, em(DEPOIS));
  assert.equal(livre.res.status, 201, JSON.stringify(livre.body));
  assert.equal(livre.body.marca_facin, false);
  assert.equal(livre.body.marca_linha, "");
});

test("plg: tenant A não enxerga nem altera o uso do tenant B", async () => {
  const { db, req } = setup();
  await db.run("INSERT INTO tenants (tenant_id, nome) VALUES ('unhas-b', 'Unhas B')");
  await req("/api/public/servicos");
  const criado = await req("/api/public/agendamentos", { method: "POST", body: booking() }, em(TETO));
  await concluir(req, criado.body.booking.id as number, TETO);
  await req("/api/suporte/plano", {
    method: "POST",
    body: JSON.stringify({ plano: "pago" }),
  }, hdrSuporte(em(TETO)));

  const b = await req("/api/owner/plano", undefined, { ...em(TETO), "x-facin-tenant": "unhas-b" });
  assert.equal(b.res.status, 200);
  assert.equal(b.body.tenant, "unhas-b");
  assert.equal(b.body.uso, 0);
  assert.equal(b.body.plano, "gratis");
  assert.equal(b.body.marca_facin, true);

  const lojaB = await req("/api/public/loja?tenant=unhas-b");
  assert.equal(lojaB.body.tenant, "unhas-b");
  assert.equal(lojaB.body.marca_facin, true);
  assert.equal(lojaB.body.uso, undefined);
  const lojaA = await req("/api/public/loja");
  assert.equal(lojaA.body.marca_facin, false);

  const usoA = await db.get<{ quantidade: number }>(
    "SELECT quantidade FROM uso_mensal WHERE tenant_id = ? AND mes = ?",
    ["default", "2026-12"],
  );
  const usoB = await db.get<{ quantidade: number }>(
    "SELECT quantidade FROM uso_mensal WHERE tenant_id = ? AND mes = ?",
    ["unhas-b", "2026-12"],
  );
  assert.equal(usoA?.quantidade, 1);
  assert.equal(usoB, null);

  const agendaB = await req("/api/owner/agendamentos", undefined, { "x-facin-tenant": "unhas-b" });
  assert.equal(agendaB.body.agendamentos.length, 0);
});

test("plg: grátis fecha recurso pago e segue lendo caixa, agenda e cadastro", async () => {
  const { req } = setup();
  await req("/api/public/servicos");
  const produto = await req("/api/owner/produtos", {
    method: "POST",
    body: JSON.stringify({ name: "Óleo novo", price: 10, stock: 3 }),
  });
  assert.equal(produto.res.status, 403);
  const lista = await req("/api/owner/produtos");
  assert.equal(lista.res.status, 200);
  assert.ok(lista.body.produtos.length >= 1);

  const pacote = await req("/api/owner/clientes/1/pacote", {
    method: "POST",
    body: JSON.stringify({ pacote_id: 1, forma_pagamento: "pix" }),
  });
  assert.equal(pacote.res.status, 403);
  const hora = await req("/api/retencao/retorno");
  assert.equal(hora.res.status, 403);
  const caixa = await req("/api/owner/caixa");
  assert.equal(caixa.res.status, 200);
  const unidade = await req("/api/auth/tenants", {
    method: "POST",
    body: JSON.stringify({ nome_negocio: "Segunda Cadeira", email: "segunda@unhas.test" }),
  });
  assert.equal(unidade.res.status, 403);

  await req("/api/settings", { method: "PUT", body: JSON.stringify({ sinal_tipo: "fixo", sinal_valor: 10 }) });
  const semSinal = await req("/api/public/agendamentos", {
    method: "POST",
    body: booking({ data: "2026-12-14", hora: "11:00", telefone: "(81) 96666-0001" }),
  }, em(TETO));
  assert.equal(semSinal.res.status, 201, JSON.stringify(semSinal.body));
  assert.equal(semSinal.body.sinal_valor, 0);

  const pago = await req("/api/suporte/plano", {
    method: "POST",
    body: JSON.stringify({ plano: "pago", unidades_extras: 1 }),
  }, hdrSuporte());
  assert.equal(pago.res.status, 200);
  const venda = await req("/api/owner/produtos", {
    method: "POST",
    body: JSON.stringify({ name: "Óleo novo", price: 10, stock: 3 }),
  });
  assert.equal(venda.res.status, 201);
  const volta = await req("/api/retencao/retorno");
  assert.equal(volta.res.status, 200);
  const comSinal = await req("/api/public/agendamentos", {
    method: "POST",
    body: booking({ data: "2026-12-14", hora: "14:00", telefone: "(81) 96666-0002", nome: "Com Sinal" }),
  }, em(TETO));
  assert.equal(comSinal.res.status, 201, JSON.stringify(comSinal.body));
  assert.equal(comSinal.body.sinal_valor, 10);
  const segunda = await req("/api/auth/tenants", {
    method: "POST",
    body: JSON.stringify({ nome_negocio: "Segunda Cadeira", email: "segunda@unhas.test" }),
  });
  assert.equal(segunda.res.status, 201, JSON.stringify(segunda.body));
  assert.notEqual(segunda.body.tenant, "default");
});

test("plg: dono autenticado não vira o plano para pago; só o suporte com o token", async () => {
  const { req } = setup();
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "dona@unhas.test", senha: "senha123", nome_negocio: "Unhas da Dona" }),
  });
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  const tenant = cad.body.tenant as string;
  const dono = { authorization: `Bearer ${cad.body.token as string}`, "x-facin-tenant": tenant };

  const tentativa = await req("/api/owner/plano", {
    method: "POST",
    body: JSON.stringify({ plano: "pago" }),
  }, dono);
  assert.equal(tentativa.res.status, 403);
  const leitura = await req("/api/owner/plano", undefined, dono);
  assert.equal(leitura.res.status, 200);
  assert.equal(leitura.body.plano, "gratis");

  const semSegredo = await req("/api/suporte/plano", {
    method: "POST",
    body: JSON.stringify({ plano: "pago" }),
  }, { "x-facin-tenant": tenant });
  assert.equal(semSegredo.res.status, 401);
  const segueGratis = await req("/api/owner/plano", undefined, dono);
  assert.equal(segueGratis.body.plano, "gratis");

  const ativado = await req("/api/suporte/plano", {
    method: "POST",
    body: JSON.stringify({ plano: "pago" }),
  }, hdrSuporte({ "x-facin-tenant": tenant }));
  assert.equal(ativado.res.status, 200, JSON.stringify(ativado.body));
  assert.equal(ativado.body.plano, "pago");
  const depois = await req("/api/owner/plano", undefined, dono);
  assert.equal(depois.body.plano, "pago");
});

test("plg: relógio de teste não vale sem a flag, e o header não muda o mês real", async () => {
  const { db, req } = setup({ FACIN_TEST_CLOCK: "" });
  await req("/api/public/servicos");
  const futuro = new Date();
  futuro.setDate(futuro.getDate() + 3);
  while (futuro.getDay() === 0) futuro.setDate(futuro.getDate() + 1);
  const data = `${futuro.getFullYear()}-${String(futuro.getMonth() + 1).padStart(2, "0")}-${String(futuro.getDate()).padStart(2, "0")}`;
  const criado = await req("/api/public/agendamentos", {
    method: "POST",
    body: booking({ data, hora: "08:00", telefone: "(81) 95555-0001" }),
  }, em("2099-06-01T15:00:00.000Z"));
  assert.equal(criado.res.status, 201, JSON.stringify(criado.body));
  await concluir(req, criado.body.booking.id as number, "2099-06-01T15:00:00.000Z");
  const linha = await db.get<{ uso_mes: string }>(
    "SELECT uso_mes FROM agendamentos WHERE id = ?",
    [criado.body.booking.id],
  );
  assert.equal(linha?.uso_mes, mesEmSaoPaulo(new Date()));
  assert.notEqual(linha?.uso_mes, "2099-06");
});
