/** Casca de navegação do painel — telas vivem em components/*. */
import { useEffect, useState } from "preact/hooks";
import { api, getToken, setToken } from "./api";
import { AgendaView } from "./components/agenda-view";
import { CaixaView } from "./components/caixa-view";
import { ClientesView } from "./components/clientes-view";
import { HojeView } from "./components/hoje-view";
import { LembretesView } from "./components/lembretes-view";
import { LoginView } from "./components/login-view";
import { MaisView } from "./components/mais-view";
import { MessagesView } from "./components/messages-view";
import { PacotesView } from "./components/pacotes-view";
import { PlanoView } from "./components/plano-view";
import { ProdutosView } from "./components/produtos-view";
import { ServicosView } from "./components/servicos-view";
import { SettingsView } from "./components/settings-view";
import { LoadingSkeleton } from "./components/ui/states";
import { NAV_PRINCIPAL, type Aba } from "./nav";

export function App() {
  const [logado, setLogado] = useState(false);
  const [checando, setChecando] = useState(true);
  const [aba, setAba] = useState<Aba>("hoje");
  const [nomeLoja, setNomeLoja] = useState("");

  useEffect(() => {
    const token = getToken();
    if (!token) {
      api<{ hasPin: boolean; accessConfigured?: boolean }>("GET", "/api/owner/status")
        .then((s) => {
          if (!s.hasPin && !s.accessConfigured) setLogado(true);
          setChecando(false);
        })
        .catch(() => setChecando(false));
    } else {
      setLogado(true);
      setChecando(false);
    }
  }, []);

  useEffect(() => {
    if (!logado) return;
    api<{ nome: string }>("GET", "/api/public/loja")
      .then((loja) => setNomeLoja(loja.nome || ""))
      .catch(() => setNomeLoja(""));
  }, [logado]);

  if (checando) {
    return (
      <div class="panel-shell">
        <LoadingSkeleton titulo="Abrindo o painel..." linhas={2} />
      </div>
    );
  }
  if (!logado) return <LoginView onLogin={() => setLogado(true)} />;

  return (
    <div class="panel-shell">
      <header class="panel-header">
        <div style={{ minWidth: 0 }}>
          <p class="panel-brand">facin</p>
          {nomeLoja && <p class="panel-shop">{nomeLoja}</p>}
        </div>
        <button
          class="btn-secondary"
          style={{ width: "auto", height: 48, padding: "0 14px" }}
          onClick={() => { setToken(null); setLogado(false); }}
        >
          Sair
        </button>
      </header>

      {aba === "hoje" && (
        <HojeView
          onIrAgenda={() => setAba("agenda")}
          onIrLembretes={() => setAba("lembretes")}
          onIrPlano={() => setAba("plano")}
        />
      )}
      {aba === "agenda" && <AgendaView />}
      {aba === "clientes" && <ClientesView />}
      {aba === "servicos" && <ServicosView />}
      {aba === "pacotes" && <PacotesView />}
      {aba === "produtos" && <ProdutosView />}
      {aba === "caixa" && <CaixaView />}
      {aba === "lembretes" && <LembretesView />}
      {aba === "mensagens" && <MessagesView />}
      {aba === "ajustes" && <SettingsView />}
      {aba === "plano" && <PlanoView />}
      {aba === "mais" && <MaisView onAbrir={setAba} />}

      <nav class="bottom-nav" aria-label="Navegação principal">
        {NAV_PRINCIPAL.map((item) => {
          const ativo = aba === item.id || (item.id === "mais" && !["hoje", "agenda", "clientes", "caixa", "mais"].includes(aba));
          return (
            <button
              key={item.id}
              class={ativo ? "active" : undefined}
              onClick={() => setAba(item.id)}
            >
              <span class="nav-dot" aria-hidden="true" />
              {item.label}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
