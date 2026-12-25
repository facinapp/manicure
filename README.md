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
- **PIN.** PIN novo tem 6 a 8 dígitos (os antigos de 4 continuam entrando). `/api/owner/setup` sem login só cria o primeiro PIN do piloto (`default`), e só com o segredo do suporte no header `x-facin-suporte` (`FACIN_SUPORTE_TOKEN`); sem ele, 404. A dona cria ou troca o PIN em Ajustes (`POST /api/owner/pin`); trocar um PIN que existe pede o PIN atual ou a senha da conta e derruba os tokens antigos.
- **Login com Google** confere o ID token no Google (`aud`, `iss`, `exp`, e-mail verificado) e entra só pelo `google_sub`, e só se o e-mail verificado do Google é o e-mail da conta (um `google_sub` plantado pelo código antigo não abre a conta: 409). E-mail que já tem conta com senha responde 409 (entre com a senha): o Google nunca é ligado a uma conta pelo e-mail. Sem `GOOGLE_CLIENT_ID`, a rota responde 503.
- **Limite de tentativas** (`core/limite.ts`, contado antes de conferir, então pedidos em paralelo não furam): PIN e senha bloqueiam depois de 5 tentativas por manicure/e-mail ou 20 por IP em 15 minutos, cada bloqueio seguido dobra (até 24 h), e há teto por dia (20 por manicure/e-mail, 100 por IP); cadastro (e-mail ou Google), no máximo 5 por IP por hora; agendar pelo link, 30 por hora por IP em cada manicure, contados só depois de o pedido passar nas validações; consultar, cancelar e remarcar, 20 em 15 minutos por IP em cada manicure. PIN e senha usam PBKDF2 (o hash antigo é refeito no próximo login certo). `/api/owner/status` não diz se a manicure tem PIN.
- **Plano pago** só vem do thelinkpays ou do suporte (`/api/suporte/plano` com `FACIN_SUPORTE_TOKEN`); a dona não marca o pago pelo painel.
- **Isolamento**: todo id que chega no pedido é conferido na manicure do pedido, e todo JOIN entre tabelas de manicure compara o `tenant_id`.
- **Rotas públicas** de agendamento devolvem só data, hora, serviço, profissional, status e o código do agendamento: nada de observações, valores, nome ou telefone. Não há lista por telefone: consultar, cancelar e remarcar pedem o código E o telefone. Pelo link, o telefone de uma cliente que já existe não troca o nome dela nem gasta o pacote; a dona desconta o pacote no painel. Manicure que não existe responde 404.
- **Pix por manicure**: cada manicure cadastra a própria chave em Configurações. `FACIN_PIX_*` e `FACIN_SHOP_NAME` do Worker só valem para o piloto `default`.
- **Código do agendamento** (`AGD-N-XXXXXX`): número de um contador único e atômico mais 6 caracteres aleatórios (30 bits). As rotas públicas só aceitam este formato; códigos antigos (`AGD-N`) a cliente resolve com a manicure, que os vê no painel.
- **Corridas**: o agendamento só é gravado se o horário segue livre na mesma instrução; cancelar devolve o crédito do pacote uma vez; o último crédito não paga dois horários; duas trocas de endereço ao mesmo tempo não partem a manicure.
- **Troca de endereço** uma vez só, antes do plano pago (conferido no thelinkpays na hora), levando todas as tabelas da manicure. Endereço com linha em qualquer tabela está em uso: troca e cadastro nunca apagam nem herdam os dados (nem o segredo) de outra manicure. O endereço antigo fica reservado para sempre (`slugs_antigos`) e o link antigo responde 404 com o endereço novo. Com o thelinkpays fora do ar, a troca espera (503).
- **Plano pago do thelinkpays** é conferido a cada leitura (cache de 1 minuto): assinatura cancelada volta ao grátis sem a dona abrir a tela do plano. Falha do thelinkpays também fica guardada por 1 minuto (uma chamada externa por minuto, não por pedido).

Bancos que já existem precisam da migração `migrations/0002_seguranca.sql` antes do deploy (ela também cria a linha em `tenants` das manicures antigas que só tinham `owner_auth` ou dados). Rode `npx wrangler d1 migrations list db-manicure --remote` antes: se a 0001 aparecer pendente (ela já foi aplicada em tempo de execução), não use `migrations apply`; rode as instruções da 0002 uma a uma com `wrangler d1 execute db-manicure --remote --command "..."`. Senão:

```sh
npx wrangler d1 migrations apply db-manicure --remote
```
