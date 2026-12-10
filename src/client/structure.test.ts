/** Estrutura do client após decomposição do painel (Onda 3). */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const ROOT = join(import.meta.dirname, ".");
const COMPONENTS = join(ROOT, "components");

const TELAS = [
  "hoje-view.tsx",
  "agenda-view.tsx",
  "clientes-view.tsx",
  "servicos-view.tsx",
  "pacotes-view.tsx",
  "produtos-view.tsx",
  "caixa-view.tsx",
  "lembretes-view.tsx",
  "messages-view.tsx",
  "settings-view.tsx",
  "mais-view.tsx",
  "login-view.tsx",
];

const PRIMITIVAS = [
  "ui/states.tsx",
];

test("client: cada tela do painel vive em components/", () => {
  for (const file of TELAS) {
    assert.ok(existsSync(join(COMPONENTS, file)), `faltou ${file}`);
  }
  for (const file of PRIMITIVAS) {
    assert.ok(existsSync(join(COMPONENTS, file)), `faltou ${file}`);
  }
});

test("client: app.tsx é casca de navegação, sem telas monolíticas embutidas", () => {
  const app = readFileSync(join(ROOT, "app.tsx"), "utf8");
  assert.match(app, /Casca de navegação/);
  assert.match(app, /HojeView/);
  assert.match(app, /AgendaView/);
  assert.match(app, /ClientesView/);
  assert.match(app, /ServicosView/);
  assert.match(app, /PacotesView/);
  assert.match(app, /ProdutosView/);
  assert.match(app, /CaixaView/);
  assert.match(app, /LembretesView/);
  assert.match(app, /MessagesView/);
  assert.match(app, /SettingsView/);
  assert.match(app, /MaisView/);
  assert.match(app, /bottom-nav/);
  assert.doesNotMatch(app, /function Hoje\(/);
  assert.doesNotMatch(app, /function AgendaTab\(/);
  assert.doesNotMatch(app, /function ClientesTab\(/);
  assert.doesNotMatch(app, /function CaixaTab\(/);
  assert.ok(app.split("\n").length < 160, "app.tsx ainda parece monolítico");
});

test("client: menu Mais lista todos os módulos com nome próprio", () => {
  const mais = readFileSync(join(COMPONENTS, "mais-view.tsx"), "utf8");
  const nav = readFileSync(join(ROOT, "nav.ts"), "utf8");
  assert.match(mais, /NAV_MAIS/);
  for (const nome of [
    "Hoje", "Agenda", "Clientes", "Serviços", "Pacotes",
    "Produtos", "Caixa", "Lembretes", "Mensagens", "Ajustes",
  ]) {
    assert.match(nav, new RegExp(nome));
  }
});

test("client: primitivas compartilhadas de estado existem", () => {
  const states = readFileSync(join(COMPONENTS, "ui/states.tsx"), "utf8");
  assert.match(states, /LoadingSkeleton/);
  assert.match(states, /ErrorState/);
  assert.match(states, /EmptyState/);
  assert.match(states, /ScreenHeader/);
});

test("client: login e landing carregam identidade da loja", () => {
  const login = readFileSync(join(COMPONENTS, "login-view.tsx"), "utf8");
  assert.match(login, /\/api\/public\/loja/);
  assert.match(login, /Esqueci a senha|Recuperar acesso/);
  assert.match(login, /Conta/);
  assert.match(login, /PIN/);

  const landing = readFileSync(join(ROOT, "public/landing.tsx"), "utf8");
  assert.match(landing, /\/api\/public\/loja/);
  assert.match(landing, /hero-public|HERO_IMG/);
  assert.match(landing, /endereco|Endereço/);
  assert.match(landing, /Horários/);
  assert.doesNotMatch(landing, /plataforma|micro SaaS|CRM|dashboard|sistema de gestão/i);
});

test("client: components não está vazio e tem depth de módulo", () => {
  const files = readdirSync(COMPONENTS).filter((f) => f.endsWith(".tsx"));
  assert.ok(files.length >= 12, `esperava ≥12 views, veio ${files.length}`);
});

test("client: telas de módulo usam estados vazios/carregando/erro", () => {
  for (const file of [
    "hoje-view.tsx", "agenda-view.tsx", "clientes-view.tsx", "servicos-view.tsx",
    "pacotes-view.tsx", "produtos-view.tsx", "caixa-view.tsx", "lembretes-view.tsx",
  ]) {
    const src = readFileSync(join(COMPONENTS, file), "utf8");
    assert.match(src, /LoadingSkeleton/, `${file} sem LoadingSkeleton`);
    assert.match(src, /ErrorState/, `${file} sem ErrorState`);
    assert.match(src, /EmptyState/, `${file} sem EmptyState`);
  }
});
