/**
 * Rotas da dona — painel, PIN, agendamentos, cadastros, pacotes,
 * produtos e caixa.
 *
 * O PIN (setup/login/status) é público por necessidade; o resto passa
 * pela guarda do index.ts e exige o token da dona do próprio tenant.
 * O login por PIN tem limite de tentativas por tenant e por IP.
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner, requireOwnerStrict, setupOwnerPin, loginOwnerPin, ownerHasPin, criarPinDaConta, trocarPinDoDono } from "../lib/auth.ts";
import { segredoConfere } from "./suporte.ts";
import { LIMITE_CONTA, LIMITE_IP, ipDoPedido, tentar, limparTentativas, mensagemBloqueio } from "../core/limite.ts";
import { getSettings, nomeDaLoja } from "../lib/settings.ts";
import { createBooking, cancelBooking, usarPacote } from "../lib/create-booking.ts";
import {
  getBooking, listBookingsForDate, caixaDoDia, resumoDoDia,
  canTransition, calcularComissao,
} from "../lib/bookings.ts";
import { carregarAgendamentoFila, gerarFilaParaAgendamento, cancelarFilaPendente } from "../lib/lembretes.ts";
import { ensureSeeded } from "../seed.ts";
import { avaliarPlano, exigirPago, registrarConclusao, relogioPedido, type RecursoPago } from "../lib/plg.ts";

export const ownerRoutes = new Hono();

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

async function guard(c: Parameters<typeof requireOwner>[0]) {
  const owner = await requireOwner(c);
  if (!owner) return null;
  return owner;
}

async function gateRecurso(c: Parameters<typeof requireOwner>[0], recurso: RecursoPago): Promise<string | null> {
  return exigirPago(tenantId(c), recurso);
}

/* ---------- PIN da dona ---------- */

// Sem token, o setup só cria o primeiro PIN do piloto (`default`), e só com
// o segredo do suporte (header x-facin-suporte = FACIN_SUPORTE_TOKEN); sem
// ele, 404. Uma manicure cadastrada só cria o PIN já logada na conta.
ownerRoutes.post("/api/owner/setup", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  const pin = String(body?.pin ?? "");
  if (await requireOwner(c as never)) {
    const result = await criarPinDaConta(tenant, pin);
    if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
    return c.json({ ok: true });
  }
  const esperado = String((c.env as Record<string, unknown> | undefined)?.FACIN_SUPORTE_TOKEN ?? "");
  const suporte = segredoConfere(esperado, c.req.header("x-facin-suporte") ?? "");
  if (!suporte) {
    return c.json({ error: "Manicure não encontrada. Para criar a sua, faça o cadastro com e-mail e senha." }, 404);
  }
  if (await ownerHasPin(c, tenant)) {
    return c.json({ error: "PIN já criado para esta manicure — entre com o PIN." }, 409);
  }
  const result = await setupOwnerPin(c, tenant, pin, suporte);
  if (!result.ok) {
    if (result.status === 409) return c.json({ error: "Entre com a conta da manicure para criar o PIN." }, 401);
    return c.json({ error: result.error }, result.status ?? 400);
  }
  return c.json({ ok: true });
});

// Criar ou trocar o PIN do painel, logada. Com PIN já criado, pede o PIN
// atual ou a senha da conta (limite de tentativas do PIN). Trocar derruba
// os tokens antigos e devolve um novo.
ownerRoutes.post("/api/owner/pin", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin_novo?: string; pin_atual?: string; senha?: string } | null;
  const chaveConta = `pin:${tenant}`;
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const result = await trocarPinDoDono(tenant, {
    pinNovo: String(body?.pin_novo ?? ""),
    pinAtual: body?.pin_atual ? String(body.pin_atual) : undefined,
    senha: body?.senha ? String(body.senha) : undefined,
  });
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
  await limparTentativas(chaveConta);
  return c.json({ ok: true, token: result.token, tenant });
});

ownerRoutes.post("/api/owner/login", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  const chaveConta = `pin:${tenant}`;
  // Conta a tentativa ANTES de conferir o PIN, numa instrução só: uma rajada
  // em paralelo não passa do limite. Cada bloqueio seguido dobra (até 24 h),
  // e o teto por dia (20) segura quem espera a janela vencer.
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const result = await loginOwnerPin(c, tenant, String(body?.pin ?? ""));
  if (!result.ok) return c.json({ error: result.error }, 401);
  await limparTentativas(chaveConta);
  return c.json({ ok: true, token: result.token, tenant });
});

// Aberta: não diz se a manicure tem PIN (seria a lista de alvos para
// adivinhar PIN). O painel não usa esse dado.
ownerRoutes.get("/api/owner/status", async (c) => {
  return c.json({ tenant: tenantId(c) });
});

ownerRoutes.get("/api/owner/me", async (c) => {
  const owner = await requireOwnerStrict(c);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  return c.json({ tenant: owner.tenant, iss: owner.iss ?? null });
});

/* ---------- Resumo e caixa ---------- */

ownerRoutes.get("/api/owner/resumo", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  const resumo = await resumoDoDia(tenant, data);
  const settings = await getSettings(tenant);
  return c.json({ ...resumo, shopName: await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined) });
});

ownerRoutes.get("/api/owner/caixa", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  const caixa = await caixaDoDia(tenant, data);
  return c.json(caixa);
});

/* ---------- Agendamentos ---------- */

ownerRoutes.get("/api/owner/agendamentos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data");
  const status = c.req.query("status");
  const clienteId = Number(c.req.query("cliente_id") ?? 0);
  let rows;
  if (data) {
    rows = await listBookingsForDate(tenant, data);
  } else if (clienteId > 0) {
    rows = await query(
      `SELECT b.*, c.name as cliente_name, c.phone as cliente_phone, s.name as servico_name, st.name as profissional_name
       FROM agendamentos b LEFT JOIN clientes c ON c.id = b.cliente_id AND c.tenant_id = b.tenant_id
       LEFT JOIN servicos s ON s.id = b.servico_id AND s.tenant_id = b.tenant_id LEFT JOIN profissionais st ON st.id = b.profissional_id AND st.tenant_id = b.tenant_id
       WHERE b.tenant_id = ? AND b.cliente_id = ? ORDER BY b.scheduled_date DESC, b.start_time DESC`,
      [tenant, clienteId],
    );
  } else {
    rows = await query(
      `SELECT b.*, c.name as cliente_name, c.phone as cliente_phone, s.name as servico_name, st.name as profissional_name
       FROM agendamentos b LEFT JOIN clientes c ON c.id = b.cliente_id AND c.tenant_id = b.tenant_id
       LEFT JOIN servicos s ON s.id = b.servico_id AND s.tenant_id = b.tenant_id LEFT JOIN profissionais st ON st.id = b.profissional_id AND st.tenant_id = b.tenant_id
       WHERE b.tenant_id = ? ORDER BY b.scheduled_date DESC, b.start_time DESC LIMIT 200`,
      [tenant],
    );
  }
  if (status) rows = rows.filter((r: { status: string }) => r.status === status);
  return c.json({ agendamentos: rows });
});

ownerRoutes.get("/api/owner/agendamentos/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const booking = await getBooking(tenant, Number(c.req.param("id")));
  if (!booking) return c.json({ error: "Agendamento não encontrado." }, 404);
  const produtos = await query(
    `SELECT ap.*, p.name as produto_name FROM agendamento_produtos ap
     LEFT JOIN produtos p ON p.id = ap.produto_id AND p.tenant_id = ap.tenant_id WHERE ap.tenant_id = ? AND ap.agendamento_id = ?`,
    [tenant, booking.id],
  );
  return c.json({ ...booking, produtos });
});

ownerRoutes.post("/api/owner/agendamentos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    nome?: string; telefone?: string; email?: string; servico_id?: number;
    profissional_id?: number; data?: string; hora?: string; observacoes?: string;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const result = await createBooking(
    {
      tenant,
      nome: body.nome ?? "",
      telefone: body.telefone ?? "",
      email: body.email ?? "",
      servicoId: Number(body.servico_id ?? 0),
      profissionalId: Number(body.profissional_id ?? 0),
      data: String(body.data ?? ""),
      hora: String(body.hora ?? ""),
      observacoes: body.observacoes ?? "",
      termoAceito: true,
      origem: "painel",
    },
    (c.env ?? {}) as Record<string, unknown>,
    relogioPedido(c),
  );
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
  const settings = await getSettings(tenant);
  const shopName = await nomeDaLoja(tenant, settings, c.env as Record<string, unknown> | undefined);
  const apt = await carregarAgendamentoFila(tenant, result.bookingId!);
  if (apt) await gerarFilaParaAgendamento(tenant, shopName, apt, settings.lembrete_janelas);
  return c.json({ ok: true, identifier: result.identifier }, 201);
});

ownerRoutes.patch("/api/owner/agendamentos/:id/status", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { status?: string; forma_pagamento?: string } | null;
  const to = String(body?.status ?? "");
  const booking = await getBooking(tenant, id);
  if (!booking) return c.json({ error: "Agendamento não encontrado." }, 404);
  if (!canTransition(booking.status, to)) {
    return c.json({ error: `Não dá para mudar de ${booking.status} para ${to}.` }, 400);
  }
  if (to === "concluido") {
    const forma = String(body?.forma_pagamento ?? "").trim();
    if (!forma) return c.json({ error: "Informe a forma de pagamento para concluir." }, 400);
    const profissional = await get<{ comissao_percent: number }>(
      "SELECT comissao_percent FROM profissionais WHERE id = ? AND tenant_id = ?",
      [booking.profissional_id, tenant],
    );
    const comissao = calcularComissao(booking.total, profissional?.comissao_percent ?? 0);
    // Condicionado ao status lido: um cancelamento ao mesmo tempo não vira
    // conclusão (nem o contrário).
    const mudou = await run(
      "UPDATE agendamentos SET status = 'concluido', forma_pagamento = ?, comissao_valor = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND status = ?",
      [forma, comissao, id, tenant, booking.status],
    );
    if (!mudou.changes) return c.json({ error: "O agendamento mudou agora há pouco. Atualize a tela." }, 409);
    await registrarConclusao(tenant, id, relogioPedido(c));
    await cancelarFilaPendente(tenant, id);
  } else if (to === "cancelado") {
    await cancelBooking(tenant, id);
    await cancelarFilaPendente(tenant, id);
  } else {
    await run(
      "UPDATE agendamentos SET status = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
      [to, id, tenant],
    );
  }
  const updated = await getBooking(tenant, id);
  return c.json({ ok: true, booking: updated });
});

ownerRoutes.post("/api/owner/agendamentos/:id/sinal-confirmado", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const booking = await getBooking(tenant, id);
  if (!booking) return c.json({ error: "Agendamento não encontrado." }, 404);
  if (booking.sinal_status !== "pendente") {
    return c.json({ error: "Este agendamento não tem sinal pendente." }, 400);
  }
  await run(
    "UPDATE agendamentos SET sinal_status = 'confirmado', updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [id, tenant],
  );
  return c.json({ ok: true });
});

// Horário marcado pelo link público sai avulso; a dona desconta do pacote aqui.
ownerRoutes.post("/api/owner/agendamentos/:id/usar-pacote", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const result = await usarPacote(tenantId(c), Number(c.req.param("id")), relogioPedido(c));
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
  return c.json({ ok: true });
});

ownerRoutes.post("/api/owner/agendamentos/:id/produtos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const bloqueio = await gateRecurso(c, "produtos");
  if (bloqueio) return c.json({ error: bloqueio }, 403);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as {
    produto_id?: number; quantidade?: number; forma_pagamento?: string;
  } | null;
  const produtoId = Number(body?.produto_id ?? 0);
  const quantidade = Number(body?.quantidade ?? 1);
  const forma = String(body?.forma_pagamento ?? "").trim();
  if (!Number.isInteger(produtoId) || produtoId <= 0) return c.json({ error: "Escolha o produto." }, 400);
  if (!Number.isInteger(quantidade) || quantidade <= 0) return c.json({ error: "Quantidade inválida." }, 400);
  if (!forma) return c.json({ error: "Informe a forma de pagamento." }, 400);
  const booking = await getBooking(tenant, id);
  if (!booking) return c.json({ error: "Agendamento não encontrado." }, 404);
  const produto = await get<{ id: number; price: number; stock: number }>(
    "SELECT id, price, stock FROM produtos WHERE id = ? AND tenant_id = ?", [produtoId, tenant],
  );
  if (!produto) return c.json({ error: "Produto não encontrado." }, 404);
  if (produto.stock < quantidade) return c.json({ error: "Estoque insuficiente." }, 409);
  await run(
    "UPDATE produtos SET stock = stock - ? WHERE id = ? AND tenant_id = ?",
    [quantidade, produtoId, tenant],
  );
  await run(
    "INSERT INTO agendamento_produtos (tenant_id, agendamento_id, produto_id, quantidade, preco_unitario, forma_pagamento) VALUES (?, ?, ?, ?, ?, ?)",
    [tenant, id, produtoId, quantidade, produto.price, forma],
  );
  return c.json({ ok: true }, 201);
});

/* ---------- Cadastros ---------- */

function crud(
  table: string,
  cols: string[],
  required: string[],
  defaults: Record<string, unknown> = {},
  recurso?: RecursoPago,
) {
  const r = new Hono();
  r.get("/", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    await ensureSeeded();
    const tenant = tenantId(c);
    const rows = await query(`SELECT * FROM ${table} WHERE tenant_id = ? ORDER BY id`, [tenant]);
    return c.json({ [table]: rows });
  });
  r.post("/", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    if (recurso) {
      const bloqueio = await gateRecurso(c, recurso);
      if (bloqueio) return c.json({ error: bloqueio }, 403);
    }
    const tenant = tenantId(c);
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "Dados inválidos." }, 400);
    for (const col of required) {
      if (body[col] === undefined || body[col] === null || String(body[col]).trim() === "") {
        return c.json({ error: `Informe ${col}.` }, 400);
      }
    }
    const values = cols.map((col) => body[col] ?? defaults[col] ?? null);
    const res = await run(
      `INSERT INTO ${table} (tenant_id, ${cols.join(", ")}) VALUES (?, ${cols.map(() => "?").join(", ")})`,
      [tenant, ...values],
    );
    return c.json({ ok: true, id: Number(res.lastInsertRowid) }, 201);
  });
  r.put("/:id", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    if (recurso) {
      const bloqueio = await gateRecurso(c, recurso);
      if (bloqueio) return c.json({ error: bloqueio }, 403);
    }
    const tenant = tenantId(c);
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return c.json({ error: "Dados inválidos." }, 400);
    const sets = cols.filter((col) => body[col] !== undefined).map((col) => `${col} = ?`);
    if (sets.length === 0) return c.json({ error: "Nada para atualizar." }, 400);
    const values = cols.filter((col) => body[col] !== undefined).map((col) => body[col]);
    await run(
      `UPDATE ${table} SET ${sets.join(", ")}, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`,
      [...values, Number(c.req.param("id")), tenant],
    );
    return c.json({ ok: true });
  });
  r.delete("/:id", async (c) => {
    if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
    if (recurso) {
      const bloqueio = await gateRecurso(c, recurso);
      if (bloqueio) return c.json({ error: bloqueio }, 403);
    }
    const tenant = tenantId(c);
    await run(`DELETE FROM ${table} WHERE id = ? AND tenant_id = ?`, [Number(c.req.param("id")), tenant]);
    return c.json({ ok: true });
  });
  return r;
}

ownerRoutes.route("/api/owner/clientes", crud("clientes", ["name", "email", "phone", "nao_receber_whatsapp", "cor_esmalte", "preferencias", "observacoes"], ["name", "phone"], { email: "", nao_receber_whatsapp: 0, cor_esmalte: "", preferencias: "", observacoes: "" }));
ownerRoutes.route("/api/owner/profissionais", crud("profissionais", ["name", "email", "title", "color", "comissao_percent"], ["name"], { email: "", title: "", color: "#12663D", comissao_percent: 0 }));
ownerRoutes.route("/api/owner/servicos", crud("servicos", ["name", "description", "duration", "price", "color", "category"], ["name"], { description: "", color: "#12663D", category: "servico" }));
ownerRoutes.route("/api/owner/produtos", crud("produtos", ["name", "brand", "category", "price", "cost", "stock"], ["name"], { brand: "", category: "", price: 0, cost: 0, stock: 0 }, "produtos"));
ownerRoutes.route("/api/owner/pacotes", crud("pacotes", ["nome", "sessoes_inclusas", "preco", "validade_dias", "ativo"], ["nome"], { preco: 0, validade_dias: 30, ativo: 1 }, "pacotes"));

/* ---------- Pacotes da cliente ---------- */

ownerRoutes.get("/api/owner/plano", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const visao = await avaliarPlano(tenantId(c), relogioPedido(c));
  return c.json(visao);
});

ownerRoutes.post("/api/owner/plano", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  return c.json({ error: "A troca de plano é feita pelo suporte do facin. Nada muda por aqui." }, 403);
});

ownerRoutes.post("/api/owner/clientes/:id/pacote", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const bloqueio = await gateRecurso(c, "pacotes");
  if (bloqueio) return c.json({ error: bloqueio }, 403);
  const tenant = tenantId(c);
  const clienteId = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { pacote_id?: number; forma_pagamento?: string } | null;
  const pacoteId = Number(body?.pacote_id ?? 0);
  const forma = String(body?.forma_pagamento ?? "").trim();
  if (!Number.isInteger(pacoteId) || pacoteId <= 0) return c.json({ error: "Escolha o pacote." }, 400);
  if (!forma) return c.json({ error: "Informe a forma de pagamento." }, 400);
  const cliente = await get<{ id: number }>("SELECT id FROM clientes WHERE id = ? AND tenant_id = ?", [clienteId, tenant]);
  if (!cliente) return c.json({ error: "Cliente não encontrada." }, 404);
  const pacote = await get<{ id: number; sessoes_inclusas: number; validade_dias: number }>(
    "SELECT id, sessoes_inclusas, validade_dias FROM pacotes WHERE id = ? AND tenant_id = ?", [pacoteId, tenant],
  );
  if (!pacote) return c.json({ error: "Pacote não encontrado." }, 404);
  const hoje = todayISO();
  const valido = new Date(Date.now() + pacote.validade_dias * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await run(
    "INSERT INTO pacotes_clientes (tenant_id, cliente_id, pacote_id, creditos_restantes, comprado_em, valido_ate, forma_pagamento) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [tenant, clienteId, pacoteId, pacote.sessoes_inclusas, hoje, valido, forma],
  );
  return c.json({ ok: true }, 201);
});

ownerRoutes.get("/api/owner/clientes/:id/pacotes", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const rows = await query(
    `SELECT pa.*, p.nome as pacote_nome FROM pacotes_clientes pa
     LEFT JOIN pacotes p ON p.id = pa.pacote_id AND p.tenant_id = pa.tenant_id
     WHERE pa.tenant_id = ? AND pa.cliente_id = ? ORDER BY pa.comprado_em DESC`,
    [tenant, Number(c.req.param("id"))],
  );
  return c.json({ pacotes: rows });
});

ownerRoutes.get("/api/owner/clientes/:id/historico", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const clienteId = Number(c.req.param("id"));
  const cliente = await get(
    "SELECT * FROM clientes WHERE id = ? AND tenant_id = ?", [clienteId, tenant],
  );
  if (!cliente) return c.json({ error: "Cliente não encontrada." }, 404);
  const historico = await query(
    `SELECT b.*, s.name as servico_name, st.name as profissional_name
     FROM agendamentos b
     LEFT JOIN servicos s ON s.id = b.servico_id AND s.tenant_id = b.tenant_id
     LEFT JOIN profissionais st ON st.id = b.profissional_id AND st.tenant_id = b.tenant_id
     WHERE b.tenant_id = ? AND b.cliente_id = ?
     ORDER BY b.scheduled_date DESC, b.start_time DESC LIMIT 50`,
    [tenant, clienteId],
  );
  return c.json({ cliente, historico });
});

ownerRoutes.post("/api/owner/clientes/:id/opt-out", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const clienteId = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null) as { nao_receber_whatsapp?: boolean } | null;
  await run(
    "UPDATE clientes SET nao_receber_whatsapp = ? WHERE id = ? AND tenant_id = ?",
    [body?.nao_receber_whatsapp ? 1 : 0, clienteId, tenant],
  );
  return c.json({ ok: true });
});
