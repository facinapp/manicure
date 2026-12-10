/** Tela Clientes — lista, detalhe, criação e edição de fichas. */
import { useEffect, useState } from "preact/hooks";
import { api, type Cliente } from "../api";
import { formatPhone } from "../lib/format";
import { formatDateInput } from "./date-input";
import { EmptyState, ErrBanner, ErrorState, LoadingSkeleton, OkBanner, ScreenHeader } from "./ui/states";

const vazio = { name: "", phone: "", email: "", cor_esmalte: "", preferencias: "", observacoes: "" };

export function ClientesView() {
  const [lista, setLista] = useState<Cliente[]>([]);
  const [selecionado, setSelecionado] = useState<Cliente | null>(null);
  const [pacotesCliente, setPacotesCliente] = useState<Array<{ pacote_nome: string; creditos_restantes: number; valido_ate: string }>>([]);
  const [historico, setHistorico] = useState<Array<{ servico_name: string; scheduled_date: string; status: string }>>([]);
  const [form, setForm] = useState({ ...vazio });
  const [editando, setEditando] = useState<number | null>(null);
  const [mostrarForm, setMostrarForm] = useState(false);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [pronta, setPronta] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [busca, setBusca] = useState("");

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const d = await api<{ clientes: Cliente[] }>("GET", "/api/owner/clientes");
      setLista(d.clientes);
      setPronta(true);
    } catch (e) {
      setPronta(false);
      setErro((e as Error).message || "Não foi possível carregar as clientes.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function abrirCliente(a: Cliente) {
    setSelecionado(a);
    setMostrarForm(false);
    setErro("");
    try {
      const p = await api<{ pacotes: typeof pacotesCliente }>("GET", `/api/owner/clientes/${a.id}/pacotes`);
      setPacotesCliente(p.pacotes);
      const h = await api<{ historico: typeof historico; cliente: Cliente }>("GET", `/api/owner/clientes/${a.id}/historico`);
      setHistorico(h.historico);
      setSelecionado(h.cliente);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  function abrirNovo() {
    setEditando(null);
    setSelecionado(null);
    setForm({ ...vazio });
    setMostrarForm(true);
    setOk("");
    setErro("");
  }

  function abrirEditar(c: Cliente) {
    setEditando(c.id);
    setForm({
      name: c.name || "",
      phone: c.phone || "",
      email: c.email || "",
      cor_esmalte: c.cor_esmalte || "",
      preferencias: c.preferencias || "",
      observacoes: c.observacoes || "",
    });
    setMostrarForm(true);
    setOk("");
    setErro("");
  }

  async function salvar() {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      if (!form.name.trim()) throw new Error("Informe o nome da cliente.");
      if (!form.phone.trim()) throw new Error("Informe o telefone.");
      const body = {
        name: form.name.trim(),
        phone: form.phone,
        email: form.email,
        cor_esmalte: form.cor_esmalte,
        preferencias: form.preferencias,
        observacoes: form.observacoes,
      };
      if (editando) {
        await api("PUT", `/api/owner/clientes/${editando}`, body);
        setOk("Cliente atualizada.");
      } else {
        await api("POST", "/api/owner/clientes", body);
        setOk("Cliente criada.");
      }
      setMostrarForm(false);
      setSelecionado(null);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  if (carregando && !pronta) return <LoadingSkeleton titulo="Carregando clientes..." linhas={4} />;
  if (!pronta && erro) return <ErrorState mensagem={erro} onRetry={carregar} />;

  const filtradas = lista.filter((c) => {
    const q = busca.trim().toLowerCase();
    if (!q) return true;
    return c.name.toLowerCase().includes(q) || (c.phone || "").includes(q) || (c.cor_esmalte || "").toLowerCase().includes(q);
  });

  return (
    <div>
      <ScreenHeader
        titulo="Clientes"
        subtitulo="Fichas, cor de esmalte, pacotes e histórico."
        acao={
          <button class="btn-primary" style={{ width: "auto", padding: "0 14px", height: 48 }} onClick={abrirNovo}>
            Nova
          </button>
        }
      />
      <ErrBanner mensagem={erro} />
      <OkBanner mensagem={ok} />

      <label class="label" htmlFor="cli-busca">Buscar</label>
      <input
        id="cli-busca"
        class="field"
        placeholder="Nome, telefone ou esmalte"
        value={busca}
        onInput={(e) => setBusca((e.target as HTMLInputElement).value)}
        style={{ marginBottom: 16 }}
      />

      {mostrarForm && (
        <div class="card" style={{ marginBottom: 16 }}>
          <p style={{ margin: "0 0 12px", fontWeight: 600 }}>{editando ? "Editar cliente" : "Nova cliente"}</p>
          <label class="label" htmlFor="cli-nome">Nome</label>
          <input id="cli-nome" class="field" value={form.name} onInput={(e) => setForm({ ...form, name: (e.target as HTMLInputElement).value })} />
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="cli-tel">Telefone</label>
            <input
              id="cli-tel"
              class="field"
              value={form.phone}
              onInput={(e) => setForm({ ...form, phone: formatPhone((e.target as HTMLInputElement).value) })}
            />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="cli-email">E-mail</label>
            <input id="cli-email" class="field" value={form.email} onInput={(e) => setForm({ ...form, email: (e.target as HTMLInputElement).value })} />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="cli-esmalte">Cor / esmalte</label>
            <input id="cli-esmalte" class="field" placeholder="Ex.: vermelho clássico" value={form.cor_esmalte} onInput={(e) => setForm({ ...form, cor_esmalte: (e.target as HTMLInputElement).value })} />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="cli-pref">Preferências</label>
            <input id="cli-pref" class="field" value={form.preferencias} onInput={(e) => setForm({ ...form, preferencias: (e.target as HTMLInputElement).value })} />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="cli-obs">Observações</label>
            <textarea id="cli-obs" class="field" value={form.observacoes} onInput={(e) => setForm({ ...form, observacoes: (e.target as HTMLTextAreaElement).value })} />
          </div>
          <div class="touch-row">
            <button class="btn-primary" style={{ flex: 1 }} disabled={salvando} onClick={salvar}>
              {salvando ? "Salvando..." : "Salvar"}
            </button>
            <button class="btn-secondary" style={{ flex: 1 }} onClick={() => setMostrarForm(false)}>Cancelar</button>
          </div>
        </div>
      )}

      {filtradas.length === 0 && !mostrarForm && (
        <EmptyState
          titulo={busca ? "Nenhuma cliente encontrada" : "Nenhuma cliente ainda"}
          texto={busca
            ? "Tente outro nome, telefone ou cor de esmalte."
            : "Cadastre a primeira cliente ou aguarde um horário marcado pelo link público."}
          acao={busca ? undefined : "Cadastrar cliente"}
          onAcao={busca ? undefined : abrirNovo}
        />
      )}

      {!selecionado && filtradas.map((a) => (
        <button
          key={a.id}
          class="card"
          style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer", fontFamily: "inherit", color: "inherit" }}
          onClick={() => abrirCliente(a)}
        >
          <p style={{ margin: 0, fontWeight: 600 }}>{a.name}</p>
          <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>{a.phone}</p>
          {a.cor_esmalte && (
            <p style={{ margin: "4px 0 0", color: "var(--color-text-secondary)", fontSize: 13 }}>Esmalte: {a.cor_esmalte}</p>
          )}
        </button>
      ))}

      {selecionado && !mostrarForm && (
        <div class="card" style={{ marginTop: 4 }}>
          <p style={{ margin: 0, fontWeight: 700, fontSize: 18 }}>{selecionado.name}</p>
          <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>{selecionado.phone}</p>
          {selecionado.email && (
            <p style={{ margin: "4px 0 0", color: "var(--color-text-secondary)", fontSize: 14 }}>{selecionado.email}</p>
          )}
          {selecionado.cor_esmalte && (
            <p style={{ margin: "8px 0 0", color: "var(--color-text-secondary)", fontSize: 14 }}>Cor / esmalte: {selecionado.cor_esmalte}</p>
          )}
          {selecionado.preferencias && (
            <p style={{ margin: "4px 0 0", color: "var(--color-text-secondary)", fontSize: 14 }}>Preferências: {selecionado.preferencias}</p>
          )}
          {selecionado.observacoes && (
            <p style={{ margin: "4px 0 0", color: "var(--color-text-secondary)", fontSize: 14 }}>Observações: {selecionado.observacoes}</p>
          )}

          <h3 style={{ fontSize: 16, margin: "16px 0 8px" }}>Pacotes</h3>
          {pacotesCliente.length === 0 && <p style={{ color: "var(--color-text-muted)", fontSize: 14 }}>Nenhum pacote comprado.</p>}
          {pacotesCliente.map((p, i) => (
            <p key={i} style={{ margin: "4px 0", color: "var(--color-text-secondary)", fontSize: 14 }}>
              {p.pacote_nome} · {p.creditos_restantes} créditos · válido até {formatDateInput(p.valido_ate)}
            </p>
          ))}

          <h3 style={{ fontSize: 16, margin: "16px 0 8px" }}>Histórico</h3>
          {historico.length === 0 && <p style={{ color: "var(--color-text-muted)", fontSize: 14 }}>Nenhum serviço ainda.</p>}
          {historico.slice(0, 12).map((h, i) => (
            <p key={i} style={{ margin: "4px 0", color: "var(--color-text-secondary)", fontSize: 14 }}>
              {h.servico_name} · {formatDateInput(h.scheduled_date)} · {h.status}
            </p>
          ))}

          <div class="touch-row">
            <button class="btn-primary" style={{ flex: 1 }} onClick={() => abrirEditar(selecionado)}>Editar</button>
            <button class="btn-secondary" style={{ flex: 1 }} onClick={() => setSelecionado(null)}>Voltar à lista</button>
          </div>
        </div>
      )}
    </div>
  );
}
