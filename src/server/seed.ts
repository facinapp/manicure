/**
 * Seed do piloto manicure — dados de exemplo em PT-BR, sem dado real.
 *
 * Profissionais, serviços com duração, produtos e pacotes de sessões.
 * O seed só insere quando a tabela está vazia no D1 inteiro (piloto) ou
 * quando o tenant novo não tem profissionais (seedTenant, cadastro).
 * Sample data must never fail a request; retry on the next one.
 */
import { get, query, run } from "./db.ts";

/** [id, name, email, title, color, comissao_percent] */
const PROFISSIONAIS: ReadonlyArray<readonly [number, string, string, string, string, number]> = [
  [1, "Juliana Rocha", "", "Manicure", "#12663D", 40],
  [2, "Fernanda Alves", "", "Nail designer", "#0D4F2F", 40],
  [3, "Patricia Nunes", "", "Manicure e pedicure", "#78440A", 35],
];

/** [id, name, description, duration, price, color, category] */
const SERVICOS: ReadonlyArray<readonly [number, string, string, number, number, string, string]> = [
  [1, "Mão", "Manicure clássica com cutícula e esmaltação.", 45, 35, "#12663D", "manicure"],
  [2, "Pé", "Pedicure com lixa, cutícula e esmaltação.", 60, 40, "#12663D", "pedicure"],
  [3, "Mão e pé", "Manicure e pedicure no mesmo atendimento.", 90, 65, "#0D4F2F", "combo"],
  [4, "Esmaltação em gel", "Esmaltação em gel nas unhas naturais.", 60, 55, "#0D4F2F", "gel"],
  [5, "Alongamento em gel", "Alongamento em gel com formato e acabamento.", 120, 120, "#78440A", "alongamento"],
  [6, "Manutenção do alongamento", "Manutenção do alongamento em gel.", 90, 80, "#78440A", "alongamento"],
  [7, "Nail art", "Decoração por sessão, sob consulta do desenho.", 45, 30, "#57534C", "nailart"],
  [8, "Remoção de gel", "Remoção segura de gel ou alongamento.", 30, 25, "#8B1D1D", "remocao"],
];

/** Quais serviços cada profissional faz (profissional_id, servico_id). */
const PROFISSIONAL_SERVICOS: ReadonlyArray<readonly [number, number]> = [
  [1, 1], [1, 2], [1, 3], [1, 4], [1, 8],
  [2, 4], [2, 5], [2, 6], [2, 7], [2, 8],
  [3, 1], [3, 2], [3, 3], [3, 4], [3, 7], [3, 8],
];

/** [id, name, email, phone, cor_esmalte, preferencias, observacoes] */
const CLIENTES: ReadonlyArray<readonly [number, string, string, string, string, string, string]> = [
  [1, "Ana Souza", "", "(81) 99911-2233", "Rosa chá", "Prefere formato amendoado", "Unha fraca"],
  [2, "Bruno Almeida", "", "(81) 98822-3344", "Nude", "", ""],
  [3, "Carla Mendes", "", "(81) 97733-4455", "Vermelho clássico", "Gosta de nail art discreta", "Alergia a acetona forte"],
  [4, "Diego Ferreira", "", "(81) 96644-5566", "", "", ""],
];

/** [id, name, brand, category, price, cost, stock] */
const PRODUTOS: ReadonlyArray<readonly [number, string, string, string, number, number, number]> = [
  [1, "Esmalte cremoso", "Casa", "esmalte", 18.9, 8, 24],
  [2, "Base fortalecedora", "Casa", "base", 22.9, 10, 15],
  [3, "Óleo de cutícula", "Casa", "cuidado", 16.9, 7, 20],
  [4, "Kit de unha", "Casa", "kit", 49.9, 22, 8],
];

/** [id, nome, sessoes_inclusas, preco, validade_dias, ativo] */
const PACOTES: ReadonlyArray<readonly [number, string, number, number, number, number]> = [
  [1, "Pacote 4 mãos", 4, 120, 45, 1],
  [2, "Pacote 4 mãos e pés", 4, 220, 45, 1],
  [3, "Pacote mensal de esmaltação em gel", 4, 180, 30, 1],
];

async function seedIfEmpty(
  table: string,
  cols: string[],
  rows: ReadonlyArray<readonly unknown[]>,
): Promise<void> {
  const row = await get<{ count: number }>(`SELECT COUNT(*) as count FROM ${table}`);
  if ((row?.count ?? 0) > 0) return;
  const placeholders = cols.map(() => "?").join(", ");
  for (const values of rows) {
    await run(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${placeholders})`, [...values]);
  }
}

export async function ensureSeeded(): Promise<void> {
  try {
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('booking_counter', '0')");
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('booking_prefix', 'AGD')");
    await seedIfEmpty("profissionais", ["id", "name", "email", "title", "color", "comissao_percent"], PROFISSIONAIS);
    await seedIfEmpty("servicos", ["id", "name", "description", "duration", "price", "color", "category"], SERVICOS);
    await seedIfEmpty("clientes", ["id", "name", "email", "phone", "cor_esmalte", "preferencias", "observacoes"], CLIENTES);
    await seedIfEmpty("produtos", ["id", "name", "brand", "category", "price", "cost", "stock"], PRODUTOS);
    await seedIfEmpty("pacotes", ["id", "nome", "sessoes_inclusas", "preco", "validade_dias", "ativo"], PACOTES);
    const mapCount = await get<{ count: number }>("SELECT COUNT(*) as count FROM profissional_servicos");
    if ((mapCount?.count ?? 0) === 0) {
      for (const [profissionalId, servicoId] of PROFISSIONAL_SERVICOS) {
        await run(
          "INSERT INTO profissional_servicos (tenant_id, profissional_id, servico_id) VALUES ('default', ?, ?)",
          [profissionalId, servicoId],
        );
      }
    }
  } catch {
    // Sample data must never fail a request; retry on the next one.
  }
}

/**
 * Seed de um tenant novo (cadastro): os mesmos profissionais, serviços,
 * produtos e pacotes de exemplo do piloto, com o tenant_id do novo tenant
 * e ids próprios (autoincremento). Idempotente: se o tenant já tem
 * profissionais, não faz nada. Grava o nome real na configuração e no
 * registro de tenants para a landing e a /p/<slug> exibirem o negócio.
 */
export async function seedTenant(tenant: string, nomeNegocio = ""): Promise<void> {
  const existing = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM profissionais WHERE tenant_id = ?", [tenant],
  );
  if ((existing?.count ?? 0) > 0) {
    if (nomeNegocio) {
      await run(
        "INSERT INTO configuracoes (tenant_id, nome) VALUES (?, ?) ON CONFLICT(tenant_id) DO UPDATE SET nome = excluded.nome",
        [tenant, nomeNegocio],
      ).catch(() => null);
      await run("UPDATE tenants SET nome = ? WHERE tenant_id = ?", [nomeNegocio, tenant]).catch(() => null);
    }
    return;
  }

  const profissionalIds: number[] = [];
  for (const [, name, email, title, color, comissao] of PROFISSIONAIS) {
    const res = await run(
      "INSERT INTO profissionais (tenant_id, name, email, title, color, comissao_percent) VALUES (?, ?, ?, ?, ?, ?)",
      [tenant, name, email, title, color, comissao],
    );
    profissionalIds.push(Number(res.lastInsertRowid));
  }

  const servicoIds: number[] = [];
  for (const [, name, description, duration, price, color, category] of SERVICOS) {
    const res = await run(
      "INSERT INTO servicos (tenant_id, name, description, duration, price, color, category) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [tenant, name, description, duration, price, color, category],
    );
    servicoIds.push(Number(res.lastInsertRowid));
  }

  for (const [profIdx, servIdx] of PROFISSIONAL_SERVICOS) {
    const profissionalId = profissionalIds[profIdx - 1];
    const servicoId = servicoIds[servIdx - 1];
    if (!profissionalId || !servicoId) continue;
    await run(
      "INSERT INTO profissional_servicos (tenant_id, profissional_id, servico_id) VALUES (?, ?, ?)",
      [tenant, profissionalId, servicoId],
    );
  }

  for (const [, name, brand, category, price, cost, stock] of PRODUTOS) {
    await run(
      "INSERT INTO produtos (tenant_id, name, brand, category, price, cost, stock) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [tenant, name, brand, category, price, cost, stock],
    );
  }
  for (const [, nome, sessoesInclusas, preco, validadeDias, ativo] of PACOTES) {
    await run(
      "INSERT INTO pacotes (tenant_id, nome, sessoes_inclusas, preco, validade_dias, ativo) VALUES (?, ?, ?, ?, ?, ?)",
      [tenant, nome, sessoesInclusas, preco, validadeDias, ativo],
    );
  }
  await run(
    "INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES (?, ?, '')",
    [tenant, nomeNegocio],
  );
  if (nomeNegocio) {
    await run("UPDATE tenants SET nome = ? WHERE tenant_id = ?", [nomeNegocio, tenant]);
    await run(
      "INSERT INTO configuracoes (tenant_id, nome) VALUES (?, ?) ON CONFLICT(tenant_id) DO UPDATE SET nome = excluded.nome",
      [tenant, nomeNegocio],
    );
  }
}

export async function listProfissionais(tenant: string): Promise<unknown[]> {
  return query("SELECT * FROM profissionais WHERE tenant_id = ? ORDER BY name", [tenant]);
}
