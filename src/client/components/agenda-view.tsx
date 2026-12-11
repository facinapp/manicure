/** Tela Agenda — lista, criação e gestão de horários. */
import { useEffect, useState } from "preact/hooks";
import { api, type Agendamento } from "../api";
import { formatBRL, formatPhone, hojeISO, statusPill } from "../lib/format";
import { DateInput, formatDateInput, parseDateInput } from "./date-input";
import { EmptyState, ErrBanner, ErrorState, LoadingSkeleton, OkBanner, ScreenHeader } from "./ui/states";
import { NotaRecurso, PlanoFaixa, type PlanoVisao } from "./plano-faixa";

export function AgendaView() {
  const [data, setData] = useState(hojeISO());
  const [lista, setLista] = useState<Agendamento[]>([]);
  const [detalhe, setDetalhe] = useState<Agendamento | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [pronta, setPronta] = useState(false);
  const [mostrarNovo, setMostrarNovo] = useState(false);
  const [servicos, setServicos] = useState<Array<{ id: number; name: string; price: number }>>([]);
  const [profissionais, setProfissionais] = useState<Array<{ id: number; name: string }>>([]);
  const [forma, setForma] = useState<Record<number, string>>({});
  const [produtoVenda, setProdutoVenda] = useState({ produto_id: 0, quantidade: 1, forma_pagamento: "pix" });
  const [produtos, setProdutos] = useState<Array<{ id: number; name: string; stock: number }>>([]);
  const [novo, setNovo] = useState({
    nome: "", telefone: "", servico_id: 0, profissional_id: 0, hora: "10:00",
  });
  const [salvando, setSalvando] = useState(false);
  const [visao, setVisao] = useState<PlanoVisao | null>(null);
  const produtosLiberados = visao?.recursos.find((r) => r.id === "produtos")?.liberado === true;

  async function carregar(d: string) {
    setErro("");
    setCarregando(true);
    try {
      const r = await api<{ agendamentos: Agendamento[] }>("GET", `/api/owner/agendamentos?data=${d}`);
      setLista(r.agendamentos);
      const svc = await api<{ servicos: Array<{ id: number; name: string; price: number }> }>("GET", "/api/owner/servicos");
      setServicos(svc.servicos);
      const prof = await api<{ profissionais: Array<{ id: number; name: string }> }>("GET", "/api/owner/profissionais");
      setProfissionais(prof.profissionais);
      const prod = await api<{ produtos: Array<{ id: number; name: string; stock: number }> }>("GET", "/api/owner/produtos");
      setProdutos(prod.produtos);
      setPronta(true);
    } catch (e) {
      setLista([]);
      setPronta(false);
      setErro((e as Error).message || "Não foi possível carregar a agenda.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(data); }, [data]);

  async function criarAgendamento() {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      if (!novo.nome.trim() || !novo.telefone.trim()) {
        throw new Error("Informe o nome e o telefone da cliente.");
      }
      if (!novo.servico_id || !novo.profissional_id) {
        throw new Error("Escolha o serviço e a profissional.");
      }
      const d = await api<{ ok: boolean; identifier: string }>("POST", "/api/owner/agendamentos", {
        nome: novo.nome,
        telefone: novo.telefone,
        servico_id: novo.servico_id,
        profissional_id: novo.profissional_id,
        data,
        hora: novo.hora,
      });
      setOk(`Horário ${d.identifier} criado.`);
      setMostrarNovo(false);
      setNovo({ nome: "", telefone: "", servico_id: 0, profissional_id: 0, hora: "10:00" });
      await carregar(data);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  async function mudarStatus(id: number, status: string) {
    setErro("");
    setOk("");
    try {
      const body: Record<string, unknown> = { status };
      if (status === "concluido") {
        const f = forma[id];
        if (!f) { setErro("Escolha a forma de pagamento para concluir."); return; }
        body.forma_pagamento = f;
      }
      await api("PATCH", `/api/owner/agendamentos/${id}/status`, body);
      setOk(status === "cancelado" ? "Horário cancelado." : status === "concluido" ? "Atendimento concluído." : "Horário confirmado.");
      setDetalhe(null);
      await carregar(data);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function abrirDetalhe(b: Agendamento) {
    try {
      const d = await api<Agendamento>("GET", `/api/owner/agendamentos/${b.id}`);
      setDetalhe(d);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function venderProduto() {
    if (!detalhe) return;
    setErro("");
    setOk("");
    try {
      if (!produtoVenda.produto_id) throw new Error("Escolha o produto.");
      await api("POST", `/api/owner/agendamentos/${detalhe.id}/produtos`, produtoVenda);
      setOk("Produto lançado no atendimento.");
      setProdutoVenda({ produto_id: 0, quantidade: 1, forma_pagamento: "pix" });
      await abrirDetalhe(detalhe);
      await carregar(data);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && !pronta) return <LoadingSkeleton titulo="Abrindo a agenda..." linhas={4} />;
  if (!pronta && erro) return <ErrorState mensagem={erro} onRetry={() => carregar(data)} />;

  return (
    <div>
      <ScreenHeader
        titulo="Agenda"
        subtitulo="Horários do dia, criação e status."
        acao={
          <button
            class="btn-primary"
            style={{ width: "auto", padding: "0 14px", height: 48 }}
            onClick={() => {
              if (visao && !visao.pode_criar) {
                setMostrarNovo(false);
                setOk("");
                setErro(visao.erro_criacao);
                return;
              }
              setMostrarNovo(true);
              setOk("");
              setErro("");
            }}
          >
            Novo
          </button>
        }
      />

      <PlanoFaixa onVisao={setVisao} />

      <div style={{ marginBottom: 16 }}>
        <DateInput
          key={data}
          value={formatDateInput(data)}
          onChange={(v) => {
            const iso = parseDateInput(v);
            if (iso) { setData(iso); setDetalhe(null); }
          }}
        />
      </div>

      <ErrBanner mensagem={erro} />
      <OkBanner mensagem={ok} />

      {mostrarNovo && (
        <div class="card" style={{ marginBottom: 16 }}>
          <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Novo horário</p>
          <label class="label" htmlFor="ag-nome">Cliente</label>
          <input id="ag-nome" class="field" placeholder="Nome da cliente" value={novo.nome} onInput={(e) => setNovo({ ...novo, nome: (e.target as HTMLInputElement).value })} />
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="ag-tel">Telefone</label>
            <input
              id="ag-tel"
              class="field"
              placeholder="(00) 00000-0000"
              value={novo.telefone}
              onInput={(e) => setNovo({ ...novo, telefone: formatPhone((e.target as HTMLInputElement).value) })}
            />
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="ag-svc">Serviço</label>
            <select id="ag-svc" class="field" value={novo.servico_id} onChange={(e) => setNovo({ ...novo, servico_id: Number((e.target as HTMLSelectElement).value) })}>
              <option value={0}>Escolha o serviço</option>
              {servicos.map((s) => <option key={s.id} value={s.id}>{s.name} · {formatBRL(s.price)}</option>)}
            </select>
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="ag-prof">Profissional</label>
            <select id="ag-prof" class="field" value={novo.profissional_id} onChange={(e) => setNovo({ ...novo, profissional_id: Number((e.target as HTMLSelectElement).value) })}>
              <option value={0}>Escolha a profissional</option>
              {profissionais.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div style={{ marginTop: 12 }}>
            <label class="label" htmlFor="ag-hora">Hora</label>
            <input id="ag-hora" class="field" placeholder="HH:MM" value={novo.hora} onInput={(e) => setNovo({ ...novo, hora: (e.target as HTMLInputElement).value })} />
          </div>
          <div class="touch-row">
            <button class="btn-primary" style={{ flex: 1 }} disabled={salvando} onClick={criarAgendamento}>
              {salvando ? "Criando..." : "Criar horário"}
            </button>
            <button class="btn-secondary" style={{ flex: 1 }} onClick={() => setMostrarNovo(false)}>Cancelar</button>
          </div>
        </div>
      )}

      {lista.length === 0 && !mostrarNovo && (
        <EmptyState
          titulo="Nenhum horário neste dia"
          texto="Crie um horário pela dona ou compartilhe o link de agendamento com as clientes."
          acao="Criar horário"
          onAcao={() => setMostrarNovo(true)}
        />
      )}

      {lista.map((b) => {
        const pill = statusPill(b.status);
        return (
          <button
            key={b.id}
            class="card"
            style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer", fontFamily: "inherit", color: "inherit" }}
            onClick={() => abrirDetalhe(b)}
          >
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{b.cliente_name}</p>
              <span class="pill" style={{ background: pill.bg, color: pill.color }}>{pill.label}</span>
            </div>
            <p style={{ margin: "6px 0 0", color: "var(--color-text-secondary)", fontSize: 14 }}>
              {b.servico_name} · {b.profissional_name}
            </p>
            <p class="font-mono" style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>
              {b.start_time} às {b.end_time} · {formatBRL(b.total)}
            </p>
          </button>
        );
      })}

      {detalhe && (
        <div class="card" style={{ marginTop: 8, borderColor: "var(--color-brand)" }}>
          <p style={{ margin: 0, fontWeight: 700, fontSize: 18 }}>{detalhe.cliente_name}</p>
          <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>
            {detalhe.cliente_phone} · código {detalhe.identifier}
          </p>
          <p style={{ margin: "8px 0 0", color: "var(--color-text-secondary)", fontSize: 15 }}>
            {detalhe.servico_name} com {detalhe.profissional_name}
          </p>
          <p class="font-mono" style={{ margin: "4px 0 0", fontSize: 14 }}>
            {detalhe.start_time} às {detalhe.end_time} · {formatBRL(detalhe.total)}
          </p>
          {detalhe.observacoes && (
            <p style={{ margin: "8px 0 0", color: "var(--color-text-secondary)", fontSize: 14 }}>{detalhe.observacoes}</p>
          )}

          <div class="touch-row">
            {detalhe.status === "agendado" && (
              <button class="btn-secondary" onClick={() => mudarStatus(detalhe.id, "confirmado")}>Confirmar</button>
            )}
            {detalhe.status === "confirmado" && (
              <>
                <select
                  class="field"
                  style={{ flex: 1, minWidth: 120 }}
                  value={forma[detalhe.id] ?? ""}
                  onChange={(e) => setForma({ ...forma, [detalhe.id]: (e.target as HTMLSelectElement).value })}
                >
                  <option value="">Pagamento...</option>
                  <option value="pix">Pix</option>
                  <option value="dinheiro">Dinheiro</option>
                  <option value="cartao">Cartão</option>
                </select>
                <button class="btn-primary" style={{ flex: 1 }} onClick={() => mudarStatus(detalhe.id, "concluido")}>Concluir</button>
              </>
            )}
            {(detalhe.status === "agendado" || detalhe.status === "confirmado") && (
              <button class="btn-secondary" onClick={() => mudarStatus(detalhe.id, "cancelado")}>Cancelar</button>
            )}
          </div>

          {(detalhe.status === "confirmado" || detalhe.status === "concluido") && produtos.length > 0 && !produtosLiberados && (
            <div style={{ marginTop: 16 }}>
              <NotaRecurso texto={visao?.recursos.find((r) => r.id === "produtos")?.texto ?? ""} />
            </div>
          )}
          {(detalhe.status === "confirmado" || detalhe.status === "concluido") && produtos.length > 0 && produtosLiberados && (
            <div style={{ marginTop: 16, paddingTop: 16, borderTop: "1px solid var(--color-border-hairline)" }}>
              <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Lançar produto</p>
              <select class="field" value={produtoVenda.produto_id} onChange={(e) => setProdutoVenda({ ...produtoVenda, produto_id: Number((e.target as HTMLSelectElement).value) })}>
                <option value={0}>Escolha o produto</option>
                {produtos.map((p) => <option key={p.id} value={p.id}>{p.name} · estoque {p.stock}</option>)}
              </select>
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <input class="field" type="number" min={1} style={{ flex: 1 }} value={produtoVenda.quantidade} onInput={(e) => setProdutoVenda({ ...produtoVenda, quantidade: Number((e.target as HTMLInputElement).value) })} />
                <select class="field" style={{ flex: 1 }} value={produtoVenda.forma_pagamento} onChange={(e) => setProdutoVenda({ ...produtoVenda, forma_pagamento: (e.target as HTMLSelectElement).value })}>
                  <option value="pix">Pix</option>
                  <option value="dinheiro">Dinheiro</option>
                  <option value="cartao">Cartão</option>
                </select>
              </div>
              <button class="btn-secondary" style={{ marginTop: 12 }} onClick={venderProduto}>Lançar venda</button>
            </div>
          )}

          <button class="btn-ghost" onClick={() => setDetalhe(null)}>Fechar detalhe</button>
        </div>
      )}
    </div>
  );
}
