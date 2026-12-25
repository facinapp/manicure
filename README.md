# facin manicure

Agenda online para manicures e nail designers, vendida como assinatura
multi-tenant: cada manicure cadastrada é um `tenant_id` no mesmo D1.

- Worker Hono em `src/server/` (`wrangler.toml` `main = "src/server/index.ts"`) com D1.
- Painel e agenda pública em Preact (`src/client/`), servidos de `dist/`.
- `src/server/core/` é o núcleo comum dos apps facin (cripto, limite de
  tentativas, Google, Pix, thelinkpays). Não edite aqui: veja
  `src/server/core/README.md`.

O template antigo "Studio OS" (Express, EJS, Docker) que vinha neste
repositório não era usado pelo Worker e foi removido.

## Desenvolvimento

```sh
npm ci
npm test        # node --test direto em TypeScript, D1 em SQLite na memória
npm run build   # vite build -> dist/
npm run dev     # vite com proxy para o wrangler dev em :8787
```

Banco novo nasce de `src/server/schema.sql`. Banco que já existe recebe as
migrações de `migrations/` (`migrations_dir` no `wrangler.toml`).

## Plano pago pelo thelinkpays

O plano pago deste app é vendido como assinatura no [thelinkpays](https://thelinkpays.com).
O app conta o uso no plano grátis e, quando o dono quer mais, o botão
"Assinar o plano pago" abre o checkout no thelinkpays. Ao voltar, o app
confere o plano e libera o pago.

- `THELINKPAYS_URL` fica em `wrangler.toml` (`[vars]`).
- `THELINKPAYS_SECRET` (chave `tlp_sk_…`) é segredo do Worker: no painel da
  Cloudflare, em Settings › Variables and secrets, tipo Secret. A chave sai do
  Studio do thelinkpays, em Apps, e aparece uma vez só.
- Sem a chave, o app segue como antes (ativação manual pelo suporte).
- Publicação: cada merge no branch principal publica pelo Workers Builds.


## Segurança

O que o app garante, para que uma manicure que se cadastra nunca alcance os dados de outra:

- **Painel só com token da própria manicure.** Toda rota da dona exige o token assinado com o segredo da manicure (`owner_auth.jwt_secret`) e com a manicure do pedido no token. Não existe modo piloto aberto, Cloudflare Access nem PIN/segredo global (`FACIN_OWNER_PIN`, `FACIN_JWT_SECRET`, `CF_ACCESS_*` foram removidos).
- **PIN.** `/api/owner/setup` sem login só cria o primeiro PIN do piloto (`default`) numa instalação nova. Uma manicure cadastrada cria o PIN já logada na conta. Nenhum PIN existente é sobrescrito.
- **Login com Google** confere o ID token no Google (`aud`, `iss`, `exp`, e-mail verificado). Sem `GOOGLE_CLIENT_ID`, a rota responde 503.
- **Limite de tentativas** (`core/limite.ts`): PIN e senha bloqueiam depois de 5 erros por manicure/e-mail ou 20 por IP em 15 minutos; cadastro (e-mail ou Google), no máximo 5 por IP por hora. PIN e senha usam PBKDF2 (o hash antigo é refeito no próximo login certo).
- **Plano pago** só vem do thelinkpays ou do suporte (`/api/suporte/plano` com `FACIN_SUPORTE_TOKEN`); a dona não marca o pago pelo painel.
- **Isolamento**: todo id que chega no pedido é conferido na manicure do pedido, e todo JOIN entre tabelas de manicure compara o `tenant_id`.
- **Rotas públicas** de agendamento devolvem só data, hora, serviço, profissional, status e o código do agendamento: nada de observações, valores, nome ou telefone.
- **Pix por manicure**: cada manicure cadastra a própria chave em Configurações. `FACIN_PIX_*` e `FACIN_SHOP_NAME` do Worker só valem para o piloto `default`.
- **Código do agendamento** (`AGD-N`) vem de um contador único e atômico, sem repetir.
- **Troca de endereço** uma vez só, antes do plano pago, levando todas as tabelas da manicure.

Bancos que já existem precisam da migração `migrations/0002_seguranca.sql` antes do deploy:

```sh
npx wrangler d1 migrations apply db-manicure --remote
```
