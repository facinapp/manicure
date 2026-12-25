/** Login da dona — marca facin, nome da manicure, PIN ou conta, recuperação visível. */
import { useEffect, useState } from "preact/hooks";
import { api, setToken } from "../api";
import { ErrBanner, LoadingSkeleton } from "./ui/states";

export function LoginView(props: { onLogin: () => void }) {
  const [modo, setModo] = useState<"pin" | "conta">("conta");
  const [pin, setPin] = useState("");
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [nomeNegocio, setNomeNegocio] = useState("");
  const [nomeLoja, setNomeLoja] = useState("");
  const [cadastro, setCadastro] = useState(false);
  const [recuperar, setRecuperar] = useState(false);
  const [erroPin, setErroPin] = useState("");
  const [erroConta, setErroConta] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [criandoPin, setCriandoPin] = useState(false);
  const [lojaPronta, setLojaPronta] = useState(false);

  useEffect(() => {
    api<{ nome: string }>("GET", "/api/public/loja")
      .then((loja) => {
        setNomeLoja(loja.nome || "");
        setLojaPronta(true);
      })
      .catch(() => setLojaPronta(true));
  }, []);

  async function entrarPin() {
    setErroPin("");
    setCarregando(true);
    try {
      if (criandoPin) {
        await api("POST", "/api/owner/setup", { pin });
      }
      const d = await api<{ token: string; tenant: string }>("POST", "/api/owner/login", { pin });
      setToken(d.token, d.tenant);
      props.onLogin();
    } catch (e) {
      const msg = (e as Error).message;
      if (msg.includes("Nenhum PIN criado")) {
        // O PIN não nasce mais aqui (sem login): a dona cria em Ajustes.
        setCriandoPin(false);
        setErroPin("Esta manicure ainda não tem PIN. Entre com e-mail e senha e crie o PIN em Ajustes.");
      } else {
        setErroPin(msg);
      }
    } finally {
      setCarregando(false);
    }
  }

  async function entrarConta() {
    setErroConta("");
    setCarregando(true);
    try {
      const path = cadastro ? "/api/auth/cadastro" : "/api/auth/login";
      const body = cadastro
        ? { email, senha, nome_negocio: nomeNegocio }
        : { email, senha };
      const d = await api<{ token: string; tenant: string }>("POST", path, body);
      setToken(d.token, d.tenant);
      props.onLogin();
    } catch (e) {
      setErroConta((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  if (!lojaPronta) {
    return (
      <div class="panel-shell">
        <LoadingSkeleton titulo="Preparando a entrada..." linhas={2} />
      </div>
    );
  }

  return (
    <div class="panel-shell" style={{ paddingBottom: 40 }}>
      <div style={{
        margin: "8px 0 28px",
        padding: "28px 20px",
        borderRadius: 16,
        background: "linear-gradient(160deg, #E3F1EA 0%, #F4F1EA 55%, #FAF8F4 100%)",
        border: "1px solid var(--color-border-hairline)",
      }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 14, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--color-brand)" }}>
          facin
        </p>
        <h1 style={{ fontSize: 32, margin: "10px 0 6px", letterSpacing: "-0.03em", lineHeight: 1.15 }}>
          {nomeLoja || "Painel da dona"}
        </h1>
        <p style={{ color: "var(--color-text-muted)", margin: 0, fontSize: 16, lineHeight: 1.4 }}>
          Entre com a conta da manicure ou com o PIN do painel.
        </p>
      </div>

      <div style={{ display: "flex", gap: 8, marginBottom: 20 }}>
        <button
          class="btn-secondary"
          style={{ background: modo === "conta" ? "var(--color-tint)" : undefined, borderColor: modo === "conta" ? "var(--color-brand)" : undefined }}
          onClick={() => { setModo("conta"); setErroPin(""); setRecuperar(false); }}
        >
          Conta
        </button>
        <button
          class="btn-secondary"
          style={{ background: modo === "pin" ? "var(--color-tint)" : undefined, borderColor: modo === "pin" ? "var(--color-brand)" : undefined }}
          onClick={() => { setModo("pin"); setErroConta(""); setRecuperar(false); }}
        >
          PIN
        </button>
      </div>

      {modo === "pin" && (
        <div>
          <ErrBanner mensagem={erroPin} />
          <label class="label" htmlFor="pin">{criandoPin ? "Crie o PIN de acesso" : "PIN de acesso"}</label>
          <input
            id="pin"
            class="field"
            type="password"
            inputMode="numeric"
            autoComplete="current-password"
            placeholder="••••"
            maxLength={8}
            value={pin}
            onInput={(e) => setPin((e.target as HTMLInputElement).value.replace(/\D/g, "").slice(0, 8))}
            onKeyDown={(e) => {
              if (e.key === "Enter") entrarPin();
            }}
          />
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginTop: 12 }}>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
              <button
                key={n}
                class="btn-secondary"
                onClick={() => setPin((p) => (p + String(n)).slice(0, 8))}
              >
                {n}
              </button>
            ))}
            <button class="btn-secondary" onClick={() => setPin("")}>Limpar</button>
            <button class="btn-secondary" onClick={() => setPin((p) => (p + "0").slice(0, 8))}>0</button>
            <button class="btn-secondary" onClick={() => setPin((p) => p.slice(0, -1))}>Apagar</button>
          </div>
          <button class="btn-primary" style={{ marginTop: 16 }} disabled={carregando || pin.length < 4} onClick={entrarPin}>
            {carregando ? "Entrando..." : criandoPin ? "Criar PIN e entrar" : "Entrar com PIN"}
          </button>
        </div>
      )}

      {modo === "conta" && !recuperar && (
        <div>
          <ErrBanner mensagem={erroConta} />
          {cadastro && (
            <div style={{ marginBottom: 16 }}>
              <label class="label" htmlFor="nome-negocio">Nome da manicure</label>
              <input
                id="nome-negocio"
                class="field"
                placeholder="Ex.: Unhas da Flor"
                value={nomeNegocio}
                onInput={(e) => setNomeNegocio((e.target as HTMLInputElement).value)}
              />
            </div>
          )}
          <label class="label" htmlFor="email">E-mail</label>
          <input
            id="email"
            class="field"
            inputMode="email"
            placeholder="você@exemplo.com"
            value={email}
            onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
          />
          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="senha">Senha</label>
            <input
              id="senha"
              class="field"
              type="password"
              placeholder="Sua senha"
              value={senha}
              onInput={(e) => setSenha((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") entrarConta();
              }}
            />
          </div>
          <button class="btn-primary" style={{ marginTop: 20 }} disabled={carregando} onClick={entrarConta}>
            {carregando ? "Entrando..." : cadastro ? "Criar conta e entrar" : "Entrar com conta"}
          </button>
          <button class="btn-ghost" style={{ width: "100%" }} onClick={() => { setCadastro(!cadastro); setErroConta(""); }}>
            {cadastro ? "Já tenho conta" : "Criar conta da manicure"}
          </button>
          {!cadastro && (
            <button class="btn-ghost" style={{ width: "100%", marginTop: 0 }} onClick={() => setRecuperar(true)}>
              Esqueci a senha
            </button>
          )}
        </div>
      )}

      {modo === "conta" && recuperar && (
        <div class="card">
          <p style={{ margin: 0, fontWeight: 700, fontSize: 18 }}>Recuperar acesso</p>
          <p style={{ margin: "10px 0 0", color: "var(--color-text-secondary)", fontSize: 15, lineHeight: 1.45 }}>
            Se você esqueceu a senha da conta, entre com o PIN da manicure nesta mesma tela.
            Se o PIN também não estiver disponível, fale com o suporte do facin pelo e-mail{" "}
            <a href="mailto:suporte@facin.app" style={{ color: "var(--color-brand)", fontWeight: 600 }}>suporte@facin.app</a>
            {" "}informando o nome da manicure.
          </p>
          <button class="btn-primary" style={{ marginTop: 16 }} onClick={() => { setRecuperar(false); setModo("pin"); }}>
            Entrar com PIN
          </button>
          <button class="btn-ghost" style={{ width: "100%" }} onClick={() => setRecuperar(false)}>
            Voltar ao login com conta
          </button>
        </div>
      )}

      <p style={{ marginTop: 28, textAlign: "center", color: "var(--color-text-muted)", fontSize: 14 }}>
        <a href="/" style={{ color: "var(--color-brand)", fontWeight: 600 }}>Voltar para a página da manicure</a>
      </p>
    </div>
  );
}
