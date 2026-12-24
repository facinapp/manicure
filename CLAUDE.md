# facin.app · manicure

Agenda, clientes, pacotes e caixa para manicures. Um dos 20 apps da facin, vendido por assinatura no thelinkpays. Worker `facin-manicure`, D1 `db-manicure`. O `wrangler.toml` não declara rota de domínio e ainda se descreve como staging em workers.dev.

## Comandos

```bash
npm ci
npm test         # node --test com SQLite em memória; 70 testes em ~5 s
npm run build    # vite build, gera dist/
```

Não existe lint nem typecheck: `npx tsc --noEmit` falha no código atual (212 erros, a maior parte import com `.ts` e tipos implícitos), então não serve de verificação. A prova de que uma mudança funciona é `npm test` e `npm run build` passando. O CI (`.github/workflows/ci.yml`) roda só `npm ci` e `npm test` em todo PR; **o build não é coberto pelo CI**, rode à mão.

## Mapa

A parte viva é o Worker (`wrangler.toml`: `main = "src/server/index.ts"`, assets em `dist/`).

- `src/server/index.ts`: monta o app Hono e a guarda de `/api/*`. A lista `ABERTO` são as rotas de API sem login, junto com `/api/public/*` e `/api/suporte/*`.
- `src/server/routes/`: uma rota por área (`public`, `owner`, `auth`, `settings`, `lembretes`, `retencao`, `mensagens`, `suporte`, `thelinkpays`, `privacidade`).
- `src/server/lib/`: regras de negócio. `tenancy.ts` resolve a loja do pedido (contexto, `?tenant=`, header `x-facin-tenant`, `FACIN_TENANT_ID`, `default`), `auth.ts` valida a dona (Cloudflare Access, token da conta ou PIN), `thelinkpays.ts` e `plg*.ts` cuidam do plano e dos limites.
- `src/server/schema.sql`: o schema inteiro. Os testes sobem este arquivo num SQLite em memória (`test-db.ts`).
- `migrations/` (raiz, é o `migrations_dir` do D1): alterações para o banco que já existe.
- `src/client/`: painel em Preact e Tailwind 4. `public/` são as telas sem login (landing, vitrine, agendar). `src/shared/`: código dos dois lados.

**Código morto** (molde Express "Studio OS", estúdio de yoga em inglês): `src/app.js`, `src/server.js`, `src/routes/`, `src/services/`, `src/db/`, `src/lib/`, `views/`, `scripts/`, `test/*.js`, `Dockerfile`, `docker-compose.yml`, `SPEC.md`, `.env.example` e a maior parte do `README.md`. O `package.json` não tem `express` nem script que o rode, e `npm test` só pega `src/**/*.test.ts`. Não edite nem use como referência.

## Regras que não podem quebrar

1. **Toda query filtra `tenant_id`.** Cada manicure cliente é um tenant dentro do mesmo D1. Um id que chega no corpo ou na URL (`cliente_id`, `profissional_id`, `servico_id`, `pacote_id`, `produto_id`) é conferido contra o tenant antes de usar, e todo JOIN repete o filtro.
2. **Sem credencial válida, `/api/*` responde 401.** Não existe modo aberto. Rota nova de API nasce protegida; só entra em `ABERTO` ou em `/api/public/` com motivo escrito no PR.
   Estado atual: ainda não cumpre. (a) `lib/auth.ts` (`verifyOwner` e `requireOwnerStrict`) libera sem credencial quando o Access não está configurado e o tenant não tem PIN (modo piloto); (b) `/api/owner/setup` está em `ABERTO` e cria o PIN de qualquer tenant sem PIN; (c) `routes/auth.ts` aceita o `id_token` do Google sem verificar assinatura, `aud` nem `exp`; (d) `FACIN_OWNER_PIN`, se definido, vale para todos os tenants; (e) PIN e senha usam SHA-256 com sal, sem limite de tentativas.
3. **Rota pública não devolve dado pessoal só com o telefone** e não dispara chamada ao thelinkpays.
   Estado atual: `GET /api/public/meus-agendamentos?telefone=` (`routes/public.ts`) devolve os agendamentos da cliente só com o telefone.
4. **O plano só muda pelo thelinkpays ou pelo suporte** (`/api/suporte/plano` com `FACIN_SUPORTE_TOKEN`). A dona não se promove sozinha: `POST /api/owner/plano` responde 403.
5. **Segredos nunca entram no git**: `THELINKPAYS_SECRET`, `FACIN_JWT_SECRET`, `FACIN_SUPORTE_TOKEN` e PINs são secrets do Worker. `wrangler.toml` só leva vars públicas.

Mudança que encosta em auth, tenancy, cobrança ou rota pública vem com teste que prova a regra (por exemplo, a loja B tentando ler a loja A e recebendo 404 ou 401).

## Testes

Não há `makeClient` compartilhado. Cada arquivo de teste monta o seu `setup()`: `makeTestDb()` de `src/server/test-db.ts` + `createApp()` + `app.request(path, init, { DB: db, ...env })`. Para testar como dona, faça cadastro ou login na própria rota e mande o `Authorization: Bearer`; sem header o pedido é anônimo e, num tenant sem PIN, hoje cai no modo piloto da regra 2. Os testes ficam em `src/**/*.test.ts`. A pasta `test/` é do código morto e não roda.

## Entrega

- Branch padrão: `main`. O README diz que cada merge nela publica pelo Workers Builds, então **trate todo merge como publicação**. O trabalho termina em PR aberto com CI verde; merge e deploy são do Tales.
- Nunca rodar `wrangler deploy`, `wrangler d1 execute --remote`, `wrangler d1 migrations apply --remote` nem `wrangler secret` sem pedido explícito.
- Mudança de schema: `schema.sql` sozinho não altera o D1 que já tem dados. Inclua a migração em `migrations/` e diga no PR qual comando o Tales precisa rodar.
- Os workflows `ci.yml` e `guards.yml` vieram do molde e chamam actions e pacotes de terceiros (`Booyaka101/*@v1`, `npm-script-lens@latest`). Não altere workflow sem pedido.
- Faça o que foi pedido. Não corrija, otimize nem estenda nada fora do pedido, a menos que o pedido não funcione sem isso; o que encontrar pelo caminho vai como nota no PR.
- Antes de dizer que terminou, rode `npm test` e `npm run build` e relate o resultado real.

## Os outros 19 apps

Os repositórios `facinapp/*` nasceram do mesmo molde e repetem `lib/auth.ts`, `lib/tenancy.ts`, `lib/owner-crypto.ts` e a camada do thelinkpays. Uma correção nesses arquivos quase sempre vale para os outros, então avise no PR quando for o caso em vez de corrigir só aqui em silêncio.
