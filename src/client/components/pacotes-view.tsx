/** Tela Pacotes — CRUD de pacotes de sessões. */
import { useEffect, useState } from "preact/hooks";
import { api, type Pacote } from "../api";
import { formatBRL } from "../lib/format";
import { EmptyState, ErrBanner, ErrorState, LoadingSkeleton, OkBanner, ScreenHeader } from "./ui/states";
import { NotaRecurso, type PlanoVisao } from "./plano-faixa";

const vazio = { nome: "", sessoes_inclusas: 4, preco: 120, validade_dias: 45, ativo: 1 };

export function PacotesView() {
  const [lista, setLista] = useState<Pacote[]>([]);
  const [form, setForm] = useState({ ...vazio });
  const [editando, setEditando] = useState<number | null>(null);
  const [mostrarForm, setMostrarForm] = useState(false);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [pronta, setPronta] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [liberado, setLiberado] = useState(false);
  const [avisoPlano, setAvisoPlano] = useState("");

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const d = await api<{ pacotes: Pacote[] }>("GET", "/api/owner/pacotes");
      setLista(d.pacotes);
      try {
        const plano = await api<PlanoVisao>("GET", "/api/owner/plano");
        const rec = plano.recursos.find((r) => r.id === "pacotes");
        setLiberado(!!rec?.liberado);
        setAvisoPlano(rec?.texto ?? "");
      } catch { /* a lista continua visível */ }
      setPronta(true);
    } catch (e) {
      setPronta(false);
      setErro((e as Error).message || "Não foi possível carregar os pacotes.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  function abrirNovo() {
    setEditando(null);
    setForm({ ...vazio });
    setMostrarForm(true);
    setOk("");
    setErro("");
  }

  function abrirEditar(p: Pacote) {
    setEditando(p.id);
    setForm({
      nome: p.nome,
      sessoes_inclusas: p.sessoes_inclusas,
      preco: p.preco,
      validade_dias: p.validade_dias,
      ativo: p.ativo,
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
      if (!form.nome.trim()) throw new Error("Informe o nome do pacote.");
      if (editando) {
        await api("PUT", `/api/owner/pacotes/${editando}`, form);
        setOk("Pacote atualizado.");
      } else {
        await api("POST", "/api/owner/pacotes", { ...form, ativo: 1 });
        setOk("Pacote criado.");
      }
      setMostrarForm(false);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  async function alternarAtivo(p: Pacote) {
    setErro("");
    setOk("");
    try {
      await api("PUT", `/api/owner/pacotes/${p.id}`, { ...p, ativo: p.ativo ? 0 : 1 });
      setOk(p.ativo ? "Pacote desativado." : "Pacote reativado.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && !pronta) return <LoadingSkeleton titulo="Carregando pacotes..." />;
  if (!pronta && erro) return <ErrorState mensagem={erro} onRetry={carregar} />;

  return (
    <div>
      <ScreenHeader
        titulo="Pacotes"
        subtitulo="Sessões de unhas com crédito e validade."
        acao={liberado ? (
          <button class="btn-primary" style={{ width: "auto", padding: "0 14px", height: 48 }} onClick={abrirNovo}>
            Novo
          </button>
        ) : undefined}
      />
      {!liberado && <NotaRecurso texto={avisoPlano} />}
      <ErrBanner mensagem={erro} />
      <OkBanner mensagem={ok} />

      {mostrarForm && (
        <div class="card" style={{ marginBottom: 16 }}>
          <p style={{ margin: "0 0 12px", fontWeight: 600 }}>{editando ? "Editar pacote" : "Novo pacote"}</p>
          <label class="label" htmlFor="pct-nome">Nome</label>
          <input id="pct-nome" class="field" value={form.nome} onInput={(e) => setForm({ ...form, nome: (e.target as HTMLInputElement).value })} />
          <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
            <div style={{ flex: 1 }}>
              <label class="label" htmlFor="pct-ses">Sessões</label>
              <input id="pct-ses" class="field" type="number" min={1} value={form.sessoes_inclusas} onInput={(e) => setForm({ ...form, sessoes_inclusas: Number((e.target as HTMLInputElement).value) })} />
            </div>
            <div style={{ flex: 1 }}>
              <label class="label" htmlFor="pct-preco">Preço (R$)</label>
              <input id="pct-preco" class="field" type="number" min={0} step="0.01" value={form.preco} onInput={(e) => setForm({ ...form, preco: Number((e.target as HTMLInputElement).value) })} />
            </div>
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="pct-val">Validade (dias)</label>
            <input id="pct-val" class="field" type="number" min={1} value={form.validade_dias} onInput={(e) => setForm({ ...form, validade_dias: Number((e.target as HTMLInputElement).value) })} />
          </div>
          <div class="touch-row">
            <button class="btn-primary" style={{ flex: 1 }} disabled={salvando} onClick={salvar}>
              {salvando ? "Salvando..." : "Salvar"}
            </button>
            <button class="btn-secondary" style={{ flex: 1 }} onClick={() => setMostrarForm(false)}>Cancelar</button>
          </div>
        </div>
      )}

      {lista.length === 0 && !mostrarForm && liberado && (
        <EmptyState
          titulo="Nenhum pacote ainda"
          texto="Crie um pacote de sessões para a cliente voltar com crédito. Ex.: 4 manicures com validade de 45 dias."
          acao="Criar pacote"
          onAcao={abrirNovo}
        />
      )}

      {lista.map((p) => (
        <div key={p.id} class="card" style={{ marginBottom: 12 }}>
          <button
            style={{ display: "block", width: "100%", textAlign: "left", background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "inherit", color: "inherit" }}
            onClick={() => { if (liberado) abrirEditar(p); }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{p.nome}{p.ativo ? "" : " (inativo)"}</p>
              <p class="font-mono" style={{ margin: 0, fontWeight: 700 }}>{formatBRL(p.preco)}</p>
            </div>
            <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>
              {p.sessoes_inclusas} sessões · válido por {p.validade_dias} dias
            </p>
          </button>
          {liberado && (
            <div class="touch-row">
              <button class="btn-secondary" onClick={() => abrirEditar(p)}>Editar</button>
              <button class="btn-secondary" onClick={() => alternarAtivo(p)}>
                {p.ativo ? "Desativar" : "Reativar"}
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
