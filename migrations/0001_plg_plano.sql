-- Plano da manicure, uso mensal de agendamentos concluídos e a folga de 72h.
-- Aplicar no D1 já existente. Banco novo nasce com o mesmo formato em schema.sql.
-- Não há pacote de volume: o plano pago não tem teto de agendamentos.

CREATE TABLE IF NOT EXISTS tenant_plano (
  tenant_id TEXT PRIMARY KEY,
  plano TEXT NOT NULL DEFAULT 'gratis' CHECK (plano IN ('gratis', 'pago')),
  ativado_em TEXT,
  origem TEXT NOT NULL DEFAULT 'manual',
  carencia_inicio TEXT,
  carencia_mes TEXT,
  usuarios_extras INTEGER NOT NULL DEFAULT 0,
  unidades_extras INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS uso_mensal (
  tenant_id TEXT NOT NULL,
  mes TEXT NOT NULL,
  quantidade INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, mes)
);

ALTER TABLE agendamentos ADD COLUMN uso_mes TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_agendamentos_uso ON agendamentos(tenant_id, uso_mes);
CREATE INDEX IF NOT EXISTS idx_uso_mensal_tenant ON uso_mensal(tenant_id, mes);
