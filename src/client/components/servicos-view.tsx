/** Tela Serviços — CRUD de manicure/pedicure e profissionais. */
import { useEffect, useState } from "preact/hooks";
import { api, type Profissional, type Servico } from "../api";
import { formatBRL } from "../lib/format";
import { EmptyState, ErrBanner, ErrorState, LoadingSkeleton, OkBanner, ScreenHeader } from "./ui/states";

const vazioSvc = { name: "", description: "", duration: 60, price: 45, color: "#12663D", category: "servico" };
const vazioProf = { name: "", title: "Manicure", comissao_percent: 40 };

export function ServicosView() {
  const [lista, setLista] = useState<Servico[]>([]);
  const [profissionais, setProfissionais] = useState<Profissional[]>([]);
  const [form, setForm] = useState({ ...vazioSvc });
  const [formProf, setFormProf] = useState({ ...vazioProf });
  const [editando, setEditando] = useState<number | null>(null);
  const [editandoProf, setEditandoProf] = useState<number | null>(null);
  const [mostrarForm, setMostrarForm] = useState(false);
  const [mostrarProf, setMostrarProf] = useState(false);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [pronta, setPronta] = useState(false);
  const [salvando, setSalvando] = useState(false);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const d = await api<{ servicos: Servico[] }>("GET", "/api/owner/servicos");
      setLista(d.servicos);
      const p = await api<{ profissionais: Profissional[] }>("GET", "/api/owner/profissionais");
      setProfissionais(p.profissionais);
      setPronta(true);
    } catch (e) {
      setPronta(false);
      setErro((e as Error).message || "Não foi possível carregar os serviços.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  function abrirNovo() {
    setEditando(null);
    setForm({ ...vazioSvc });
    setMostrarForm(true);
    setOk("");
    setErro("");
  }

  function abrirEditar(s: Servico) {
    setEditando(s.id);
    setForm({
      name: s.name,
      description: s.description || "",
      duration: s.duration,
      price: s.price,
      color: s.color || "#12663D",
      category: s.category || "servico",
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
      if (!form.name.trim()) throw new Error("Informe o nome do serviço.");
      if (editando) {
        await api("PUT", `/api/owner/servicos/${editando}`, form);
        setOk("Serviço atualizado.");
      } else {
        await api("POST", "/api/owner/servicos", form);
        setOk("Serviço criado.");
      }
      setMostrarForm(false);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  async function remover(id: number) {
    setErro("");
    setOk("");
    try {
      await api("DELETE", `/api/owner/servicos/${id}`);
      setOk("Serviço removido.");
      if (editando === id) setMostrarForm(false);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  function abrirNovaProf() {
    setEditandoProf(null);
    setFormProf({ ...vazioProf });
    setMostrarProf(true);
    setOk("");
    setErro("");
  }

  function abrirEditarProf(p: Profissional) {
    setEditandoProf(p.id);
    setFormProf({
      name: p.name,
      title: p.title || "Manicure",
      comissao_percent: p.comissao_percent ?? 40,
    });
    setMostrarProf(true);
    setOk("");
    setErro("");
  }

  async function salvarProf() {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      if (!formProf.name.trim()) throw new Error("Informe o nome da profissional.");
      if (editandoProf) {
        await api("PUT", `/api/owner/profissionais/${editandoProf}`, formProf);
        setOk("Profissional atualizada.");
      } else {
        await api("POST", "/api/owner/profissionais", { ...formProf, email: "", color: "#12663D" });
        setOk("Profissional criada.");
      }
      setMostrarProf(false);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  async function removerProf(id: number) {
    setErro("");
    setOk("");
    try {
      await api("DELETE", `/api/owner/profissionais/${id}`);
      setOk("Profissional removida.");
      if (editandoProf === id) setMostrarProf(false);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && !pronta) return <LoadingSkeleton titulo="Carregando serviços..." />;
  if (!pronta && erro) return <ErrorState mensagem={erro} onRetry={carregar} />;

  return (
    <div>
      <ScreenHeader
        titulo="Serviços"
        subtitulo="Manicure, pedicure, alongamento e quem atende."
        acao={
          <button class="btn-primary" style={{ width: "auto", padding: "0 14px", height: 48 }} onClick={abrirNovo}>
            Novo
          </button>
        }
      />
      <ErrBanner mensagem={erro} />
      <OkBanner mensagem={ok} />

      {mostrarForm && (
        <div class="card" style={{ marginBottom: 16 }}>
          <p style={{ margin: "0 0 12px", fontWeight: 600 }}>{editando ? "Editar serviço" : "Novo serviço"}</p>
          <label class="label" htmlFor="svc-nome">Nome</label>
          <input id="svc-nome" class="field" value={form.name} onInput={(e) => setForm({ ...form, name: (e.target as HTMLInputElement).value })} />
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="svc-desc">Descrição</label>
            <input id="svc-desc" class="field" value={form.description} onInput={(e) => setForm({ ...form, description: (e.target as HTMLInputElement).value })} />
          </div>
          <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
            <div style={{ flex: 1 }}>
              <label class="label" htmlFor="svc-dur">Duração (min)</label>
              <input id="svc-dur" class="field" type="number" min={15} value={form.duration} onInput={(e) => setForm({ ...form, duration: Number((e.target as HTMLInputElement).value) })} />
            </div>
            <div style={{ flex: 1 }}>
              <label class="label" htmlFor="svc-preco">Preço (R$)</label>
              <input id="svc-preco" class="field" type="number" min={0} step="0.01" value={form.price} onInput={(e) => setForm({ ...form, price: Number((e.target as HTMLInputElement).value) })} />
            </div>
          </div>
          <div class="touch-row">
            <button class="btn-primary" style={{ flex: 1 }} disabled={salvando} onClick={salvar}>
              {salvando ? "Salvando..." : "Salvar"}
            </button>
            <button class="btn-secondary" style={{ flex: 1 }} onClick={() => setMostrarForm(false)}>Cancelar</button>
          </div>
          {editando && (
            <button class="btn-ghost" style={{ color: "var(--color-error-text)" }} onClick={() => remover(editando)}>
              Remover serviço
            </button>
          )}
        </div>
      )}

      {lista.length === 0 && !mostrarForm && (
        <EmptyState
          titulo="Nenhum serviço ainda"
          texto="Cadastre manicure, pedicure ou alongamento com duração e preço. Assim a agenda e a página da manicure ficam prontas."
          acao="Cadastrar serviço"
          onAcao={abrirNovo}
        />
      )}

      {lista.map((s) => (
        <button
          key={s.id}
          class="card"
          style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer", fontFamily: "inherit", color: "inherit" }}
          onClick={() => abrirEditar(s)}
        >
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{s.name}</p>
            <p class="font-mono" style={{ margin: 0, fontWeight: 700 }}>{formatBRL(s.price)}</p>
          </div>
          <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>
            {s.duration} min{s.description ? ` · ${s.description}` : ""}
          </p>
        </button>
      ))}

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, margin: "28px 0 12px" }}>
        <h2 style={{ fontSize: 18, margin: 0 }}>Profissionais</h2>
        <button class="btn-secondary" style={{ width: "auto", height: 48, padding: "0 14px" }} onClick={abrirNovaProf}>
          Nova
        </button>
      </div>

      {mostrarProf && (
        <div class="card" style={{ marginBottom: 16 }}>
          <p style={{ margin: "0 0 12px", fontWeight: 600 }}>{editandoProf ? "Editar profissional" : "Nova profissional"}</p>
          <label class="label" htmlFor="prof-nome">Nome</label>
          <input id="prof-nome" class="field" value={formProf.name} onInput={(e) => setFormProf({ ...formProf, name: (e.target as HTMLInputElement).value })} />
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="prof-titulo">Título</label>
            <input id="prof-titulo" class="field" value={formProf.title} onInput={(e) => setFormProf({ ...formProf, title: (e.target as HTMLInputElement).value })} />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="prof-com">Comissão (%)</label>
            <input id="prof-com" class="field" type="number" min={0} max={100} value={formProf.comissao_percent} onInput={(e) => setFormProf({ ...formProf, comissao_percent: Number((e.target as HTMLInputElement).value) })} />
          </div>
          <div class="touch-row">
            <button class="btn-primary" style={{ flex: 1 }} disabled={salvando} onClick={salvarProf}>
              {salvando ? "Salvando..." : "Salvar"}
            </button>
            <button class="btn-secondary" style={{ flex: 1 }} onClick={() => setMostrarProf(false)}>Cancelar</button>
          </div>
          {editandoProf && (
            <button class="btn-ghost" style={{ color: "var(--color-error-text)" }} onClick={() => removerProf(editandoProf)}>
              Remover profissional
            </button>
          )}
        </div>
      )}

      {profissionais.length === 0 && !mostrarProf && (
        <EmptyState
          titulo="Nenhuma profissional"
          texto="Cadastre quem faz as unhas para a agenda e o caixa de comissão funcionarem."
          acao="Cadastrar profissional"
          onAcao={abrirNovaProf}
        />
      )}

      {profissionais.map((p) => (
        <button
          key={p.id}
          class="card"
          style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer", fontFamily: "inherit", color: "inherit" }}
          onClick={() => abrirEditarProf(p)}
        >
          <p style={{ margin: 0, fontWeight: 600 }}>{p.name}</p>
          <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>
            {p.title}{p.comissao_percent ? ` · comissão ${p.comissao_percent}%` : ""}
          </p>
        </button>
      ))}
    </div>
  );
}
