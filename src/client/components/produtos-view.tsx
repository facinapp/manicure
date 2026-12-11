/** Tela Produtos — CRUD de esmaltes e estoque. */
import { useEffect, useState } from "preact/hooks";
import { api, type Produto } from "../api";
import { formatBRL } from "../lib/format";
import { EmptyState, ErrBanner, ErrorState, LoadingSkeleton, OkBanner, ScreenHeader } from "./ui/states";
import { NotaRecurso, type PlanoVisao } from "./plano-faixa";

const vazio = { name: "", brand: "", category: "", price: 0, cost: 0, stock: 0 };

export function ProdutosView() {
  const [lista, setLista] = useState<Produto[]>([]);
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
      const d = await api<{ produtos: Produto[] }>("GET", "/api/owner/produtos");
      setLista(d.produtos);
      try {
        const plano = await api<PlanoVisao>("GET", "/api/owner/plano");
        const rec = plano.recursos.find((r) => r.id === "produtos");
        setLiberado(!!rec?.liberado);
        setAvisoPlano(rec?.texto ?? "");
      } catch { /* a lista continua visível */ }
      setPronta(true);
    } catch (e) {
      setPronta(false);
      setErro((e as Error).message || "Não foi possível carregar os produtos.");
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

  function abrirEditar(p: Produto) {
    setEditando(p.id);
    setForm({
      name: p.name,
      brand: p.brand || "",
      category: p.category || "",
      price: p.price,
      cost: p.cost,
      stock: p.stock,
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
      if (!form.name.trim()) throw new Error("Informe o nome do produto.");
      if (editando) {
        await api("PUT", `/api/owner/produtos/${editando}`, form);
        setOk("Produto atualizado.");
      } else {
        await api("POST", "/api/owner/produtos", form);
        setOk("Produto criado.");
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
      await api("DELETE", `/api/owner/produtos/${id}`);
      setOk("Produto removido.");
      if (editando === id) setMostrarForm(false);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && !pronta) return <LoadingSkeleton titulo="Carregando produtos..." />;
  if (!pronta && erro) return <ErrorState mensagem={erro} onRetry={carregar} />;

  return (
    <div>
      <ScreenHeader
        titulo="Produtos"
        subtitulo="Esmaltes, kits e estoque da manicure."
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
          <p style={{ margin: "0 0 12px", fontWeight: 600 }}>{editando ? "Editar produto" : "Novo produto"}</p>
          <label class="label" htmlFor="prd-nome">Nome</label>
          <input id="prd-nome" class="field" value={form.name} onInput={(e) => setForm({ ...form, name: (e.target as HTMLInputElement).value })} />
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="prd-marca">Marca</label>
            <input id="prd-marca" class="field" value={form.brand} onInput={(e) => setForm({ ...form, brand: (e.target as HTMLInputElement).value })} />
          </div>
          <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
            <div style={{ flex: 1 }}>
              <label class="label" htmlFor="prd-preco">Preço (R$)</label>
              <input id="prd-preco" class="field" type="number" min={0} step="0.01" value={form.price} onInput={(e) => setForm({ ...form, price: Number((e.target as HTMLInputElement).value) })} />
            </div>
            <div style={{ flex: 1 }}>
              <label class="label" htmlFor="prd-est">Estoque</label>
              <input id="prd-est" class="field" type="number" min={0} value={form.stock} onInput={(e) => setForm({ ...form, stock: Number((e.target as HTMLInputElement).value) })} />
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
              Remover produto
            </button>
          )}
        </div>
      )}

      {lista.length === 0 && !mostrarForm && liberado && (
        <EmptyState
          titulo="Nenhum produto ainda"
          texto="Cadastre esmaltes e itens da loja para vender no atendimento e acompanhar o estoque."
          acao="Cadastrar produto"
          onAcao={abrirNovo}
        />
      )}

      {lista.map((p) => (
        <button
          key={p.id}
          class="card"
          style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer", fontFamily: "inherit", color: "inherit" }}
          onClick={() => { if (liberado) abrirEditar(p); }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{p.name}</p>
            <p class="font-mono" style={{ margin: 0, fontWeight: 700 }}>{formatBRL(p.price)}</p>
          </div>
          <p style={{ margin: "4px 0 0", color: p.stock <= 3 ? "var(--color-error-text)" : "var(--color-text-muted)", fontSize: 14 }}>
            Estoque: {p.stock}{p.stock <= 3 ? " · estoque baixo" : ""}{p.brand ? ` · ${p.brand}` : ""}
          </p>
        </button>
      ))}
    </div>
  );
}
