/** Mensagens da dona — avisos manuais para as clientes, com link wa.me. */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";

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
  const [carregando, setCarregando] = useState(false);

  const [falhaCarga, setFalhaCarga] = useState(false);

  async function carregar() {
    setErro("");
    setFalhaCarga(false);
    try {
      const d = await api<{ mensagens: Mensagem[] }>("GET", "/api/mensagens");
      setMensagens(d.mensagens);
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar as mensagens.");
      setFalhaCarga(true);
    }
  }

  useEffect(() => { carregar(); }, []);

  if (falhaCarga && mensagens.length === 0) {
    return (
      <div>
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>
          {erro}
        </p>
        <button class="btn-primary" style={{ marginTop: 16 }} onClick={carregar}>
          Tentar de novo
        </button>
      </div>
    );
  }

  async function criar() {
    setErro("");
    setCarregando(true);
    try {
      await api("POST", "/api/mensagens", { titulo, mensagem: texto });
      setTitulo("");
      setTexto("");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  async function abrir(id: number) {
    try {
      const d = await api<{ id: number; titulo: string; envios: Envio[] }>("GET", `/api/mensagens/${id}`);
      setAberta(d);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function marcarEnviado(mensagemId: number, envioId: number) {
    try {
      await api("POST", `/api/mensagens/${mensagemId}/envios/${envioId}/enviado`);
      await abrir(mensagemId);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Mensagens</h1>
      <p style={{ color: "#57534C", margin: "0 0 16px" }}>
        Escreva com {"{nome}"} e abra o WhatsApp no celular. Cliente avisado, um toque.
      </p>
      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}

      <div class="card" style={{ marginBottom: 16 }}>
        <label class="label">Título</label>
        <input class="field" value={titulo} onInput={(e) => setTitulo((e.target as HTMLInputElement).value)} />
        <div style={{ marginTop: 12 }}>
          <label class="label">Mensagem</label>
          <input class="field" value={texto} placeholder="Oi, {nome}! ..." onInput={(e) => setTexto((e.target as HTMLInputElement).value)} />
        </div>
        <button class="btn-primary" style={{ marginTop: 16 }} disabled={carregando || !titulo || !texto} onClick={criar}>
          Criar mensagem
        </button>
      </div>

      {mensagens.map((m) => (
        <button
          key={m.id}
          class="card"
          style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer" }}
          onClick={() => abrir(m.id)}
        >
          <p style={{ margin: 0, fontWeight: 600 }}>{m.titulo}</p>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
            {m.enviados}/{m.envios} enviados
          </p>
        </button>
      ))}

      {aberta && (
        <div class="card" style={{ marginTop: 8 }}>
          <p style={{ margin: 0, fontWeight: 700 }}>{aberta.titulo}</p>
          {aberta.envios.map((e) => (
            <div key={e.id} style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid #D4CEC2" }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{e.cliente_name}</p>
              <p style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>{e.mensagem}</p>
              {e.status !== "enviado" && (
                <div style={{ display: "flex", gap: 8 }}>
                  <a href={e.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", height: 44, flex: 1 }}>
                    Enviar no WhatsApp
                  </a>
                  <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => marcarEnviado(aberta.id, e.id)}>
                    Marcar enviado
                  </button>
                </div>
              )}
              {e.status === "enviado" && <p style={{ color: "#0D4F2F", fontSize: 14 }}>Enviado</p>}
            </div>
          ))}
          <button
            style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, padding: "12px 0 0", cursor: "pointer" }}
            onClick={() => setAberta(null)}
          >
            Fechar
          </button>
        </div>
      )}
    </div>
  );
}
