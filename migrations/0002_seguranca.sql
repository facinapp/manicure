-- Segurança antes da venda no thelinkpays (24/12/2026).
--
-- Para bancos NOVOS, src/server/schema.sql já cria tudo. Para o D1 que já
-- existe: wrangler d1 migrations apply db-manicure --remote
--
-- O que muda:
--  - Pix por manicure (antes vinha de FACIN_PIX_* do Worker, igual para
--    todas). O tenant piloto `default` continua com o Pix do Worker até
--    cadastrar o próprio; as outras manicures cadastram o delas em Ajustes.
--  - Troca de endereço registrada (só uma vez, antes do plano pago).
--  - Tabela de tentativas para o limite de login, cadastro e rotas públicas.
--  - Endereços antigos reservados para sempre depois de uma troca.
--  - Linha em `tenants` para toda manicure antiga que só tinha owner_auth
--    ou dados (os INSERT OR IGNORE INTO tenants do fim).
--
-- Rode UMA vez. Os ALTER TABLE falham na segunda ("duplicate column").
ALTER TABLE configuracoes ADD COLUMN pix_chave TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_nome TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_cidade TEXT NOT NULL DEFAULT '';
ALTER TABLE tenants ADD COLUMN slug_trocado_em TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS tentativas_login (chave TEXT PRIMARY KEY, tentativas INTEGER NOT NULL DEFAULT 0, janela_inicio INTEGER NOT NULL DEFAULT 0, bloqueado_ate INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS slugs_antigos (slug TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
-- Manicure antiga (criada pelo setup de PIN de antes do cadastro) tem
-- owner_auth e dados, mas não tem linha em `tenants`. Sem a linha, a troca
-- de endereço e o cadastro achariam o endereço livre; as rotas públicas
-- respondem 404. O piloto `default` fica de fora (endereço reservado).
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT tenant_id, '', '' FROM owner_auth WHERE tenant_id <> 'default' AND tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT DISTINCT tenant_id, '', '' FROM clientes WHERE tenant_id <> 'default' AND tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT DISTINCT tenant_id, '', '' FROM agendamentos WHERE tenant_id <> 'default' AND tenant_id NOT IN (SELECT tenant_id FROM tenants);
-- Loja antiga só com conta, configurações, serviços ou profissionais (modo
-- aberto antigo) também ganha a linha. `tenant_plano` e `uso_mensal` ficam
-- de fora: a vitrine antiga criava essas linhas para qualquer ?tenant=.
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT DISTINCT tenant_id, '', '' FROM tenant_contas WHERE tenant_id <> 'default' AND tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT DISTINCT tenant_id, '', '' FROM configuracoes WHERE tenant_id <> 'default' AND tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT DISTINCT tenant_id, '', '' FROM servicos WHERE tenant_id <> 'default' AND tenant_id NOT IN (SELECT tenant_id FROM tenants);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) SELECT DISTINCT tenant_id, '', '' FROM profissionais WHERE tenant_id <> 'default' AND tenant_id NOT IN (SELECT tenant_id FROM tenants);
