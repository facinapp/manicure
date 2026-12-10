/** Tela Mensagens — avisos manuais para as clientes, com link wa.me. */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { EmptyState, ErrBanner, ErrorState, LoadingSkeleton, OkBanner, ScreenHeader } from "./ui/states";

interface Mensagem {
  id: number;
  titulo: string;
  mensagem: string;
  enviar_apos: string;
  status: string;
  envios: number;
  enviados: number;
}

interface Envio {
  id: number;
  cliente_id: number;
  cliente_name: string;
  cliente_phone: string;
  status: string;
  mensagem: string;
  whatsapp_link: string;
}

export function MessagesView() {
  const [mensagens, setMensagens] = useState<Mensagem[]>([]);
  const [titulo, setTitulo] = useState("");
  const [texto, setTexto] = useState("");
  const [aberta, setAberta] = useState<null | { id: number; titulo: string; envios: Envio[] }>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [pronta, setPronta] = useState(false);
  const [mostrarForm, setMostrarForm] = useState(false);
  const [salvando, setSalvando] = useState(false);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const d = await api<{ mensagens: Mensagem[] }>("GET", "/api/mensagens");
      setMensagens(d.mensagens);
      setPronta(true);
    } catch (e) {
      setPronta(false);
      setErro((e as Error).message || "Não foi possível carregar as mensagens.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function criar() {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      if (!titulo.trim() || !texto.trim()) throw new Error("Informe o título e o texto.");
      await api("POST", "/api/mensagens", { titulo, mensagem: texto });
      setTitulo("");
      setTexto("");
      setMostrarForm(false);
      setOk("Mensagem criada. Os envios estão prontos.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  async function abrir(m: Mensagem) {
    setErro("");
    try {
      const d = await api<{ titulo: string; envios: Envio[] }>("GET", `/api/mensagens/${m.id}`);
      setAberta({ id: m.id, titulo: d.titulo || m.titulo, envios: d.envios });
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function marcarEnviado(envioId: number) {
    if (!aberta) return;
    setErro("");
    setOk("");
    try {
      await api("POST", `/api/mensagens/envios/${envioId}/enviado`);
      setOk("Marcado como enviado.");
      const d = await api<{ titulo: string; envios: Envio[] }>("GET", `/api/mensagens/${aberta.id}`);
      setAberta({ id: aberta.id, titulo: d.titulo || aberta.titulo, envios: d.envios });
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && !pronta) return <LoadingSkeleton titulo="Carregando mensagens..." />;
  if (!pronta && erro) return <ErrorState mensagem={erro} onRetry={carregar} />;

  return (
    <div>
      <ScreenHeader
        titulo="Mensagens"
        subtitulo="Avisos manuais para as clientes, com link do WhatsApp."
        acao={
          <button class="btn-primary" style={{ width: "auto", padding: "0 14px", height: 48 }} onClick={() => { setMostrarForm(true); setAberta(null); setOk(""); setErro(""); }}>
            Nova
          </button>
        }
      />
      <ErrBanner mensagem={erro} />
      <OkBanner mensagem={ok} />

      {mostrarForm && (
        <div class="card" style={{ marginBottom: 16 }}>
          <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Nova mensagem</p>
          <label class="label" htmlFor="msg-titulo">Título</label>
          <input id="msg-titulo" class="field" value={titulo} onInput={(e) => setTitulo((e.target as HTMLInputElement).value)} />
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="msg-texto">Texto</label>
            <textarea id="msg-texto" class="field" value={texto} onInput={(e) => setTexto((e.target as HTMLTextAreaElement).value)} placeholder="Use {nome} para personalizar" />
          </div>
          <div class="touch-row">
            <button class="btn-primary" style={{ flex: 1 }} disabled={salvando} onClick={criar}>
              {salvando ? "Criando..." : "Criar mensagem"}
            </button>
            <button class="btn-secondary" style={{ flex: 1 }} onClick={() => setMostrarForm(false)}>Cancelar</button>
          </div>
        </div>
      )}

      {mensagens.length === 0 && !mostrarForm && (
        <EmptyState
          titulo="Nenhuma mensagem ainda"
          texto="Crie um aviso para todas as clientes. Cada uma recebe o texto pronto com o link do WhatsApp."
          acao="Criar mensagem"
          onAcao={() => setMostrarForm(true)}
        />
      )}

      {!aberta && mensagens.map((m) => (
        <button
          key={m.id}
          class="card"
          style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer", fontFamily: "inherit", color: "inherit" }}
          onClick={() => abrir(m)}
        >
          <p style={{ margin: 0, fontWeight: 600 }}>{m.titulo}</p>
          <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>
            {m.enviados}/{m.envios} enviados · {m.status}
          </p>
        </button>
      ))}

      {aberta && (
        <div class="card">
          <p style={{ margin: 0, fontWeight: 700, fontSize: 18 }}>{aberta.titulo}</p>
          <p style={{ margin: "4px 0 12px", color: "var(--color-text-muted)", fontSize: 14 }}>
            {aberta.envios.length} envios
          </p>
          {aberta.envios.map((e) => (
            <div key={e.id} style={{ padding: "12px 0", borderTop: "1px solid var(--color-border-hairline)" }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{e.cliente_name}</p>
              <p style={{ margin: "4px 0", color: "var(--color-text-secondary)", fontSize: 14 }}>{e.mensagem}</p>
              <div class="touch-row">
                <a href={e.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", flex: 1 }}>
                  WhatsApp
                </a>
                {e.status !== "enviado" && (
                  <button class="btn-secondary" style={{ flex: 1 }} onClick={() => marcarEnviado(e.id)}>
                    Marcar enviado
                  </button>
                )}
              </div>
            </div>
          ))}
          <button class="btn-ghost" onClick={() => setAberta(null)}>Voltar à lista</button>
        </div>
      )}
    </div>
  );
}
