/** Painel da dona — hoje, agenda, clientes e caixa (navegação inferior, 4 abas). */
import { useEffect, useState } from "preact/hooks";
import { api, getToken, setToken, type Agendamento, type Servico, type Profissional, type Cliente, type Produto, type Pacote, type FilaItem } from "./api";
import { LoginView } from "./components/login-view";
import { SettingsView } from "./components/settings-view";
import { MessagesView } from "./components/messages-view";
import { DateInput, parseDateInput, formatDateInput } from "./components/date-input";

function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function hojeISO(): string {
  return new Date().toISOString().slice(0, 10);
}

function statusPill(status: string): { bg: string; color: string; label: string } {
  switch (status) {
    case "agendado": return { bg: "#FBF0D9", color: "#78440A", label: "Agendado" };
    case "confirmado": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Confirmado" };
    case "concluido": return { bg: "#E3F1EA", color: "#0D4F2F", label: "Concluído" };
    case "cancelado": return { bg: "#FBE6E4", color: "#8B1D1D", label: "Cancelado" };
    default: return { bg: "#E7E2D7", color: "#4A4640", label: status };
  }
}

function ErroCarregar(props: { mensagem: string; onRetry: () => void }) {
  return (
    <div>
      <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>
        {props.mensagem}
      </p>
      <button class="btn-primary" style={{ marginTop: 16 }} onClick={props.onRetry}>
        Tentar de novo
      </button>
    </div>
  );
}

type Aba = "hoje" | "agenda" | "clientes" | "caixa" | "mensagens" | "config";

export function App() {
  const [logado, setLogado] = useState(false);
  const [checando, setChecando] = useState(true);
  const [erroBoot, setErroBoot] = useState("");
  const [aba, setAba] = useState<Aba>("hoje");

  async function checarSessao() {
    setErroBoot("");
    setChecando(true);
    try {
      const token = getToken();
      if (!token) {
        const s = await api<{ hasPin: boolean; accessConfigured?: boolean }>("GET", "/api/owner/status");
        if (!s.hasPin && !s.accessConfigured) setLogado(true);
      } else {
        setLogado(true);
      }
    } catch (e) {
      setErroBoot((e as Error).message || "Não foi possível abrir o painel.");
    } finally {
      setChecando(false);
    }
  }

  useEffect(() => { checarSessao(); }, []);

  if (checando) return <p style={{ padding: 20, color: "#57534C" }}>Carregando...</p>;
  if (erroBoot && !logado) {
    return (
      <div style={{ maxWidth: 480, margin: "0 auto", padding: 20 }}>
        <ErroCarregar mensagem={erroBoot} onRetry={checarSessao} />
      </div>
    );
  }
  if (!logado) return <LoginView onLogin={() => setLogado(true)} />;

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px 20px 96px" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 0" }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 24, color: "#12663D" }}>facin</p>
        <div style={{ display: "flex", gap: 8 }}>
          <button class="btn-secondary" style={{ width: "auto", height: 40, padding: "0 12px" }} onClick={() => setAba("mensagens")}>
            Mensagens
          </button>
          <button class="btn-secondary" style={{ width: "auto", height: 40, padding: "0 12px" }} onClick={() => setAba("config")}>
            Ajustes
          </button>
          <button
            class="btn-secondary"
            style={{ width: "auto", height: 40, padding: "0 12px" }}
            onClick={() => { setToken(null); setLogado(false); }}
          >
            Sair
          </button>
        </div>
      </header>

      {aba === "hoje" && <Hoje />}
      {aba === "agenda" && <AgendaTab />}
      {aba === "clientes" && <ClientesTab />}
      {aba === "caixa" && <CaixaTab />}
      {aba === "mensagens" && <MessagesView />}
      {aba === "config" && <SettingsView />}

      <nav
        style={{
          position: "fixed", left: 0, right: 0, bottom: 0, background: "#FAF8F4",
          borderTop: "1px solid #D4CEC2", display: "flex", zIndex: 10,
        }}
      >
        {(["hoje", "agenda", "clientes", "caixa"] as Aba[]).map((t) => (
          <button
            key={t}
            style={{
              flex: 1, height: 64, border: "none", cursor: "pointer",
              background: "none", color: aba === t ? "#12663D" : "#57534C",
              fontWeight: aba === t ? 700 : 500, fontSize: 14,
              minWidth: 48, minHeight: 48,
            }}
            onClick={() => setAba(t)}
          >
            {t === "hoje" && "Hoje"}
            {t === "agenda" && "Agenda"}
            {t === "clientes" && "Clientes"}
            {t === "caixa" && "Caixa"}
          </button>
        ))}
      </nav>
    </div>
  );
}

function Hoje() {
  const [data, setData] = useState(hojeISO());
  const [resumo, setResumo] = useState<null | {
    total: number; por_status: Record<string, number>; receita: number; proximos: Agendamento[];
  }>(null);
  const [fila, setFila] = useState<FilaItem[]>([]);
  const [retorno, setRetorno] = useState<Array<{
    cliente_id: number; cliente_name: string; cliente_phone: string;
    ultima_visita: string; dias_sem_visita: number; mensagem: string; whatsapp_link: string;
  }>>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [forma, setForma] = useState<Record<number, string>>({});

  async function carregar(d: string) {
    setErro("");
    setCarregando(true);
    try {
      const r = await api<{ total: number; por_status: Record<string, number>; receita: number; proximos: Agendamento[] }>(
        "GET", `/api/owner/resumo?data=${d}`,
      );
      setResumo(r);
      const f = await api<{ fila: FilaItem[] }>("GET", "/api/lembretes");
      setFila(f.fila);
      const ret = await api<{ lista: typeof retorno }>("GET", "/api/retencao/retorno");
      setRetorno(ret.lista);
    } catch (e) {
      setResumo(null);
      setErro((e as Error).message || "Não foi possível carregar o dia.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(data); }, [data]);

  async function mudarStatus(id: number, status: string) {
    try {
      const body: Record<string, unknown> = { status };
      if (status === "concluido") {
        const f = forma[id];
        if (!f) { setErro("Escolha a forma de pagamento para concluir."); return; }
        body.forma_pagamento = f;
      }
      await api("PATCH", `/api/owner/agendamentos/${id}/status`, body);
      await carregar(data);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  async function marcarEnviado(id: number) {
    try {
      await api("POST", `/api/lembretes/${id}/enviado`);
      await carregar(data);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && !resumo) {
    return <p style={{ color: "#57534C" }}>Carregando o dia...</p>;
  }
  if (!resumo && erro) {
    return <ErroCarregar mensagem={erro} onRetry={() => carregar(data)} />;
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Dia organizado</h1>
      <div style={{ marginBottom: 16 }}>
        <DateInput
          value={formatDateInput(data)}
          onChange={(v) => {
            const iso = parseDateInput(v);
            if (iso) { setData(iso); }
          }}
        />
      </div>
      {erro && <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>}
      {resumo && (
        <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          <div class="card" style={{ flex: 1, textAlign: "center" }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{resumo.total}</p>
            <p style={{ margin: 0, color: "#57534C", fontSize: 13 }}>horários no dia</p>
          </div>
          <div class="card" style={{ flex: 1, textAlign: "center" }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{formatBRL(resumo.receita)}</p>
            <p style={{ margin: 0, color: "#57534C", fontSize: 13 }}>receita do dia</p>
          </div>
        </div>
      )}

      <h2 style={{ fontSize: 18, margin: "20px 0 12px" }}>Próximos horários</h2>
      {resumo?.proximos.length === 0 && <p style={{ color: "#57534C" }}>Nada agendado neste dia.</p>}
      {resumo?.proximos.map((b) => {
        const pill = statusPill(b.status);
        return (
          <div key={b.id} class="card" style={{ marginBottom: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{b.cliente_name}</p>
              <span class="pill" style={{ background: pill.bg, color: pill.color }}>{pill.label}</span>
            </div>
            <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 14 }}>
              {b.servico_name} com {b.profissional_name}
            </p>
            <p class="font-mono" style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
              {b.start_time} às {b.end_time} · {formatBRL(b.total)}
              {b.credito_origem !== "avulso" ? ` · ${b.credito_origem}` : ""}
            </p>
            <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 13 }}>Código {b.identifier}</p>
            {b.sinal_status === "pendente" && (
              <p style={{ margin: "8px 0 0", color: "#78440A", background: "#FBF0D9", borderRadius: 8, padding: "8px 10px", fontSize: 14 }}>
                Sinal de {formatBRL(b.sinal_valor)} aguardando confirmação.
                <button
                  style={{ background: "none", border: "none", color: "#78440A", fontWeight: 700, marginLeft: 8, cursor: "pointer" }}
                  onClick={async () => {
                    await api("POST", `/api/owner/agendamentos/${b.id}/sinal-confirmado`);
                    await carregar(data);
                  }}
                >
                  Confirmar recebimento
                </button>
              </p>
            )}
            <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
              {b.status === "agendado" && (
                <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => mudarStatus(b.id, "confirmado")}>
                  Confirmar
                </button>
              )}
              {b.status === "confirmado" && (
                <>
                  <select
                    class="field"
                    style={{ height: 44, flex: 1 }}
                    value={forma[b.id] ?? ""}
                    onChange={(e) => setForma({ ...forma, [b.id]: (e.target as HTMLSelectElement).value })}
                  >
                    <option value="">Pagamento...</option>
                    <option value="pix">Pix</option>
                    <option value="dinheiro">Dinheiro</option>
                    <option value="cartao">Cartão</option>
                  </select>
                  <button class="btn-primary" style={{ height: 44, flex: 1 }} onClick={() => mudarStatus(b.id, "concluido")}>
                    Concluir
                  </button>
                </>
              )}
              {(b.status === "agendado" || b.status === "confirmado") && (
                <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => mudarStatus(b.id, "cancelado")}>
                  Cancelar
                </button>
              )}
            </div>
          </div>
        );
      })}

      <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Confirmar hoje</h2>
      {fila.filter((f) => f.tipo === "confirmacao" && f.status === "pendente").length === 0 && (
        <p style={{ color: "#57534C" }}>Nada para confirmar agora.</p>
      )}
      {fila.filter((f) => f.tipo === "confirmacao" && f.status === "pendente").map((f) => (
        <div key={f.id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{f.cliente_name} · {f.identifier}</p>
          <p style={{ margin: "6px 0", color: "#4A4640", fontSize: 14 }}>{f.mensagem}</p>
          <div style={{ display: "flex", gap: 8 }}>
            <a href={f.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", height: 44, flex: 1 }}>
              Enviar no WhatsApp
            </a>
            <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => marcarEnviado(f.id)}>
              Marcar enviado
            </button>
          </div>
        </div>
      ))}

      <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Lembretes para enviar</h2>
      {fila.filter((f) => f.tipo === "lembrete" && f.status === "pendente").length === 0 && (
        <p style={{ color: "#57534C" }}>Nenhum lembrete pendente.</p>
      )}
      {fila.filter((f) => f.tipo === "lembrete" && f.status === "pendente").map((f) => (
        <div key={f.id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{f.cliente_name} · {f.identifier}</p>
          <p style={{ margin: "6px 0", color: "#4A4640", fontSize: 14 }}>{f.mensagem}</p>
          <div style={{ display: "flex", gap: 8 }}>
            <a href={f.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", height: 44, flex: 1 }}>
              Enviar no WhatsApp
            </a>
            <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => marcarEnviado(f.id)}>
              Marcar enviado
            </button>
          </div>
        </div>
      ))}

      <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Hora de voltar</h2>
      {retorno.length === 0 && <p style={{ color: "#57534C" }}>Ninguém sumido por aqui.</p>}
      {retorno.map((r) => (
        <div key={r.cliente_id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{r.cliente_name}</p>
          <p style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>
            Última visita {formatDateInput(r.ultima_visita)} · {r.dias_sem_visita} dias sem aparecer
          </p>
          <p style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>{r.mensagem}</p>
          <a href={r.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", height: 44 }}>
            Chamar no WhatsApp
          </a>
        </div>
      ))}
    </div>
  );
}

function AgendaTab() {
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [profissionais, setProfissionais] = useState<Profissional[]>([]);
  const [produtos, setProdutos] = useState<Produto[]>([]);
  const [pacotes, setPacotes] = useState<Pacote[]>([]);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [editServico, setEditServico] = useState<Servico | null>(null);
  const [novoServico, setNovoServico] = useState({ name: "", description: "", duration: 60, price: 45 });
  const [novoProf, setNovoProf] = useState({ name: "", title: "Manicure", comissao_percent: 40 });
  const [editProf, setEditProf] = useState<Profissional | null>(null);
  const [novoProduto, setNovoProduto] = useState({ name: "", brand: "", price: 0, stock: 0 });
  const [editProduto, setEditProduto] = useState<Produto | null>(null);
  const [novoPacote, setNovoPacote] = useState({ nome: "", sessoes_inclusas: 4, preco: 120, validade_dias: 45 });
  const [editPacote, setEditPacote] = useState<Pacote | null>(null);
  const [novoAgendamento, setNovoAgendamento] = useState({
    nome: "", telefone: "", servico_id: 0, profissional_id: 0, data: formatDateInput(hojeISO()), hora: "10:00",
  });

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const a = await api<{ servicos: Servico[] }>("GET", "/api/owner/servicos");
      setServicos(a.servicos);
      const p = await api<{ profissionais: Profissional[] }>("GET", "/api/owner/profissionais");
      setProfissionais(p.profissionais);
      const pr = await api<{ produtos: Produto[] }>("GET", "/api/owner/produtos");
      setProdutos(pr.produtos);
      const pc = await api<{ pacotes: Pacote[] }>("GET", "/api/owner/pacotes");
      setPacotes(pc.pacotes);
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar a agenda.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function comFeedback(acao: () => Promise<void>, sucesso: string) {
    setErro("");
    setOk("");
    try {
      await acao();
      setOk(sucesso);
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && servicos.length === 0 && !erro) {
    return <p style={{ color: "#57534C" }}>Carregando agenda...</p>;
  }
  if (erro && servicos.length === 0) {
    return <ErroCarregar mensagem={erro} onRetry={carregar} />;
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Serviços e profissionais</h1>
      {erro && <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>{erro}</p>}
      {ok && <p style={{ color: "#0D4F2F", background: "#E3F1EA", borderRadius: 12, padding: 12 }}>{ok}</p>}

      <h2 style={{ fontSize: 18, margin: "20px 0 12px" }}>Novo agendamento</h2>
      <div class="card" style={{ marginBottom: 16 }}>
        <label class="label">Cliente</label>
        <input class="field" placeholder="Nome da cliente" value={novoAgendamento.nome} onInput={(e) => setNovoAgendamento({ ...novoAgendamento, nome: (e.target as HTMLInputElement).value })} />
        <div style={{ marginTop: 12 }}>
          <label class="label">Telefone</label>
          <input class="field" placeholder="(00) 00000-0000" value={novoAgendamento.telefone} onInput={(e) => setNovoAgendamento({ ...novoAgendamento, telefone: (e.target as HTMLInputElement).value })} />
        </div>
        <div style={{ marginTop: 12 }}>
          <label class="label">Serviço</label>
          <select class="field" value={novoAgendamento.servico_id} onChange={(e) => setNovoAgendamento({ ...novoAgendamento, servico_id: Number((e.target as HTMLSelectElement).value) })}>
            <option value={0}>Escolha o serviço</option>
            {servicos.map((s) => <option key={s.id} value={s.id}>{s.name} · {formatBRL(s.price)}</option>)}
          </select>
        </div>
        <div style={{ marginTop: 12 }}>
          <label class="label">Profissional</label>
          <select class="field" value={novoAgendamento.profissional_id} onChange={(e) => setNovoAgendamento({ ...novoAgendamento, profissional_id: Number((e.target as HTMLSelectElement).value) })}>
            <option value={0}>Escolha a profissional</option>
            {profissionais.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
          <div style={{ flex: 1 }}>
            <label class="label">Data</label>
            <input class="field" placeholder="DD/MM/AAAA" value={novoAgendamento.data} onInput={(e) => setNovoAgendamento({ ...novoAgendamento, data: (e.target as HTMLInputElement).value })} />
          </div>
          <div style={{ flex: 1 }}>
            <label class="label">Hora</label>
            <input class="field" placeholder="HH:MM" value={novoAgendamento.hora} onInput={(e) => setNovoAgendamento({ ...novoAgendamento, hora: (e.target as HTMLInputElement).value })} />
          </div>
        </div>
        <button
          class="btn-primary"
          style={{ marginTop: 16 }}
          disabled={!novoAgendamento.nome || !novoAgendamento.telefone || !novoAgendamento.servico_id || !novoAgendamento.profissional_id}
          onClick={() => comFeedback(async () => {
            const iso = parseDateInput(novoAgendamento.data);
            if (!iso) throw new Error("Data inválida. Use DD/MM/AAAA.");
            await api("POST", "/api/owner/agendamentos", {
              nome: novoAgendamento.nome,
              telefone: novoAgendamento.telefone,
              servico_id: novoAgendamento.servico_id,
              profissional_id: novoAgendamento.profissional_id,
              data: iso,
              hora: novoAgendamento.hora,
            });
            setNovoAgendamento({ nome: "", telefone: "", servico_id: 0, profissional_id: 0, data: formatDateInput(hojeISO()), hora: "10:00" });
          }, "Agendamento criado. Veja em Hoje.")}
        >
          Criar agendamento
        </button>
      </div>

      <h2 style={{ fontSize: 18, margin: "20px 0 12px" }}>Serviços</h2>
      {servicos.map((a) => (
        <div key={a.id} class="card" style={{ marginBottom: 12 }}>
          {editServico?.id === a.id ? (
            <div>
              <label class="label">Nome</label>
              <input class="field" value={editServico.name} onInput={(e) => setEditServico({ ...editServico, name: (e.target as HTMLInputElement).value })} />
              <div style={{ marginTop: 8 }}>
                <label class="label">Descrição</label>
                <input class="field" value={editServico.description} onInput={(e) => setEditServico({ ...editServico, description: (e.target as HTMLInputElement).value })} />
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <input class="field" type="number" value={editServico.duration} onInput={(e) => setEditServico({ ...editServico, duration: Number((e.target as HTMLInputElement).value) })} />
                <input class="field" type="number" value={editServico.price} onInput={(e) => setEditServico({ ...editServico, price: Number((e.target as HTMLInputElement).value) })} />
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button class="btn-primary" style={{ height: 44, flex: 1 }} onClick={() => comFeedback(async () => {
                  await api("PUT", `/api/owner/servicos/${a.id}`, editServico);
                  setEditServico(null);
                }, "Serviço atualizado.")}>Salvar</button>
                <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => setEditServico(null)}>Cancelar</button>
              </div>
            </div>
          ) : (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <p style={{ margin: 0, fontWeight: 600 }}>{a.name}</p>
                <p class="font-mono" style={{ margin: 0, fontWeight: 700 }}>{formatBRL(a.price)}</p>
              </div>
              <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{a.duration} min</p>
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button class="btn-secondary" style={{ height: 40, flex: 1 }} onClick={() => setEditServico(a)}>Editar</button>
                <button class="btn-secondary" style={{ height: 40, flex: 1 }} onClick={() => comFeedback(async () => {
                  await api("DELETE", `/api/owner/servicos/${a.id}`);
                }, "Serviço removido.")}>Desativar</button>
              </div>
            </>
          )}
        </div>
      ))}
      <div class="card" style={{ marginTop: 8 }}>
        <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Novo serviço</p>
        <label class="label">Nome</label>
        <input class="field" value={novoServico.name} onInput={(e) => setNovoServico({ ...novoServico, name: (e.target as HTMLInputElement).value })} />
        <div style={{ marginTop: 12 }}>
          <label class="label">Descrição</label>
          <input class="field" value={novoServico.description} onInput={(e) => setNovoServico({ ...novoServico, description: (e.target as HTMLInputElement).value })} />
        </div>
        <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
          <div style={{ flex: 1 }}>
            <label class="label">Duração (min)</label>
            <input class="field" type="number" value={novoServico.duration} onInput={(e) => setNovoServico({ ...novoServico, duration: Number((e.target as HTMLInputElement).value) })} />
          </div>
          <div style={{ flex: 1 }}>
            <label class="label">Preço (R$)</label>
            <input class="field" type="number" value={novoServico.price} onInput={(e) => setNovoServico({ ...novoServico, price: Number((e.target as HTMLInputElement).value) })} />
          </div>
        </div>
        <button class="btn-primary" style={{ marginTop: 16 }} disabled={!novoServico.name} onClick={() => comFeedback(async () => {
          await api("POST", "/api/owner/servicos", { ...novoServico, color: "#12663D", category: "servico" });
          setNovoServico({ name: "", description: "", duration: 60, price: 45 });
        }, "Serviço criado.")}>
          Criar serviço
        </button>
      </div>

      <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Profissionais</h2>
      {profissionais.map((p) => (
        <div key={p.id} class="card" style={{ marginBottom: 12 }}>
          {editProf?.id === p.id ? (
            <div>
              <label class="label">Nome</label>
              <input class="field" value={editProf.name} onInput={(e) => setEditProf({ ...editProf, name: (e.target as HTMLInputElement).value })} />
              <div style={{ marginTop: 8 }}>
                <label class="label">Título</label>
                <input class="field" value={editProf.title} onInput={(e) => setEditProf({ ...editProf, title: (e.target as HTMLInputElement).value })} />
              </div>
              <div style={{ marginTop: 8 }}>
                <label class="label">Comissão (%)</label>
                <input class="field" type="number" value={editProf.comissao_percent ?? 0} onInput={(e) => setEditProf({ ...editProf, comissao_percent: Number((e.target as HTMLInputElement).value) })} />
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button class="btn-primary" style={{ height: 44, flex: 1 }} onClick={() => comFeedback(async () => {
                  await api("PUT", `/api/owner/profissionais/${p.id}`, editProf);
                  setEditProf(null);
                }, "Profissional atualizada.")}>Salvar</button>
                <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => setEditProf(null)}>Cancelar</button>
              </div>
            </div>
          ) : (
            <>
              <p style={{ margin: 0, fontWeight: 600 }}>{p.name}</p>
              <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
                {p.title}{p.comissao_percent ? ` · comissão ${p.comissao_percent}%` : ""}
              </p>
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button class="btn-secondary" style={{ height: 40, flex: 1 }} onClick={() => setEditProf(p)}>Editar</button>
                <button class="btn-secondary" style={{ height: 40, flex: 1 }} onClick={() => comFeedback(async () => {
                  await api("DELETE", `/api/owner/profissionais/${p.id}`);
                }, "Profissional removida.")}>Desativar</button>
              </div>
            </>
          )}
        </div>
      ))}
      <div class="card">
        <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Nova profissional</p>
        <label class="label">Nome</label>
        <input class="field" value={novoProf.name} onInput={(e) => setNovoProf({ ...novoProf, name: (e.target as HTMLInputElement).value })} />
        <div style={{ marginTop: 12 }}>
          <label class="label">Título</label>
          <input class="field" value={novoProf.title} onInput={(e) => setNovoProf({ ...novoProf, title: (e.target as HTMLInputElement).value })} />
        </div>
        <button class="btn-primary" style={{ marginTop: 16 }} disabled={!novoProf.name} onClick={() => comFeedback(async () => {
          await api("POST", "/api/owner/profissionais", { ...novoProf, email: "", color: "#12663D" });
          setNovoProf({ name: "", title: "Manicure", comissao_percent: 40 });
        }, "Profissional criada.")}>
          Criar profissional
        </button>
      </div>

      <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Produtos</h2>
      {produtos.map((p) => (
        <div key={p.id} class="card" style={{ marginBottom: 12 }}>
          {editProduto?.id === p.id ? (
            <div>
              <label class="label">Nome</label>
              <input class="field" value={editProduto.name} onInput={(e) => setEditProduto({ ...editProduto, name: (e.target as HTMLInputElement).value })} />
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <input class="field" type="number" value={editProduto.price} onInput={(e) => setEditProduto({ ...editProduto, price: Number((e.target as HTMLInputElement).value) })} />
                <input class="field" type="number" value={editProduto.stock} onInput={(e) => setEditProduto({ ...editProduto, stock: Number((e.target as HTMLInputElement).value) })} />
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button class="btn-primary" style={{ height: 44, flex: 1 }} onClick={() => comFeedback(async () => {
                  await api("PUT", `/api/owner/produtos/${p.id}`, editProduto);
                  setEditProduto(null);
                }, "Produto atualizado.")}>Salvar</button>
                <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => setEditProduto(null)}>Cancelar</button>
              </div>
            </div>
          ) : (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <p style={{ margin: 0, fontWeight: 600 }}>{p.name}</p>
                <p class="font-mono" style={{ margin: 0, fontWeight: 700 }}>{formatBRL(p.price)}</p>
              </div>
              <p style={{ margin: "4px 0 0", color: p.stock <= 3 ? "#8B1D1D" : "#57534C", fontSize: 14 }}>
                Estoque: {p.stock} {p.stock <= 3 ? "· estoque baixo" : ""}
              </p>
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button class="btn-secondary" style={{ height: 40, flex: 1 }} onClick={() => setEditProduto(p)}>Editar</button>
                <button class="btn-secondary" style={{ height: 40, flex: 1 }} onClick={() => comFeedback(async () => {
                  await api("DELETE", `/api/owner/produtos/${p.id}`);
                }, "Produto removido.")}>Desativar</button>
              </div>
            </>
          )}
        </div>
      ))}
      <div class="card">
        <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Novo produto</p>
        <label class="label">Nome</label>
        <input class="field" value={novoProduto.name} onInput={(e) => setNovoProduto({ ...novoProduto, name: (e.target as HTMLInputElement).value })} />
        <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
          <div style={{ flex: 1 }}>
            <label class="label">Preço (R$)</label>
            <input class="field" type="number" value={novoProduto.price} onInput={(e) => setNovoProduto({ ...novoProduto, price: Number((e.target as HTMLInputElement).value) })} />
          </div>
          <div style={{ flex: 1 }}>
            <label class="label">Estoque</label>
            <input class="field" type="number" value={novoProduto.stock} onInput={(e) => setNovoProduto({ ...novoProduto, stock: Number((e.target as HTMLInputElement).value) })} />
          </div>
        </div>
        <button class="btn-primary" style={{ marginTop: 16 }} disabled={!novoProduto.name} onClick={() => comFeedback(async () => {
          await api("POST", "/api/owner/produtos", { ...novoProduto, category: "", cost: 0 });
          setNovoProduto({ name: "", brand: "", price: 0, stock: 0 });
        }, "Produto criado.")}>
          Criar produto
        </button>
      </div>

      <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Pacotes de sessões</h2>
      {pacotes.map((p) => (
        <div key={p.id} class="card" style={{ marginBottom: 12 }}>
          {editPacote?.id === p.id ? (
            <div>
              <label class="label">Nome</label>
              <input class="field" value={editPacote.nome} onInput={(e) => setEditPacote({ ...editPacote, nome: (e.target as HTMLInputElement).value })} />
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <input class="field" type="number" value={editPacote.sessoes_inclusas} onInput={(e) => setEditPacote({ ...editPacote, sessoes_inclusas: Number((e.target as HTMLInputElement).value) })} />
                <input class="field" type="number" value={editPacote.preco} onInput={(e) => setEditPacote({ ...editPacote, preco: Number((e.target as HTMLInputElement).value) })} />
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button class="btn-primary" style={{ height: 44, flex: 1 }} onClick={() => comFeedback(async () => {
                  await api("PUT", `/api/owner/pacotes/${p.id}`, editPacote);
                  setEditPacote(null);
                }, "Pacote atualizado.")}>Salvar</button>
                <button class="btn-secondary" style={{ height: 44, flex: 1 }} onClick={() => setEditPacote(null)}>Cancelar</button>
              </div>
            </div>
          ) : (
            <>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <p style={{ margin: 0, fontWeight: 600 }}>{p.nome}{p.ativo ? "" : " (inativo)"}</p>
                <p class="font-mono" style={{ margin: 0, fontWeight: 700 }}>{formatBRL(p.preco)}</p>
              </div>
              <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
                {p.sessoes_inclusas} sessões · válido por {p.validade_dias} dias
              </p>
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button class="btn-secondary" style={{ height: 40, flex: 1 }} onClick={() => setEditPacote(p)}>Editar</button>
                <button class="btn-secondary" style={{ height: 40, flex: 1 }} onClick={() => comFeedback(async () => {
                  await api("PUT", `/api/owner/pacotes/${p.id}`, { ...p, ativo: p.ativo ? 0 : 1 });
                }, p.ativo ? "Pacote desativado." : "Pacote reativado.")}>
                  {p.ativo ? "Desativar" : "Reativar"}
                </button>
              </div>
            </>
          )}
        </div>
      ))}
      <div class="card">
        <p style={{ margin: "0 0 12px", fontWeight: 600 }}>Novo pacote</p>
        <label class="label">Nome</label>
        <input class="field" value={novoPacote.nome} onInput={(e) => setNovoPacote({ ...novoPacote, nome: (e.target as HTMLInputElement).value })} />
        <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
          <div style={{ flex: 1 }}>
            <label class="label">Sessões</label>
            <input class="field" type="number" value={novoPacote.sessoes_inclusas} onInput={(e) => setNovoPacote({ ...novoPacote, sessoes_inclusas: Number((e.target as HTMLInputElement).value) })} />
          </div>
          <div style={{ flex: 1 }}>
            <label class="label">Preço (R$)</label>
            <input class="field" type="number" value={novoPacote.preco} onInput={(e) => setNovoPacote({ ...novoPacote, preco: Number((e.target as HTMLInputElement).value) })} />
          </div>
        </div>
        <button class="btn-primary" style={{ marginTop: 16 }} disabled={!novoPacote.nome} onClick={() => comFeedback(async () => {
          await api("POST", "/api/owner/pacotes", { ...novoPacote, ativo: 1 });
          setNovoPacote({ nome: "", sessoes_inclusas: 4, preco: 120, validade_dias: 45 });
        }, "Pacote criado.")}>
          Criar pacote
        </button>
      </div>
    </div>
  );
}

function ClientesTab() {
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [selecionado, setSelecionado] = useState<Cliente | null>(null);
  const [pacotesCliente, setPacotesCliente] = useState<Array<{ pacote_nome: string; creditos_restantes: number; valido_ate: string }>>([]);
  const [historico, setHistorico] = useState<Array<{ servico_name: string; scheduled_date: string; status: string }>>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const d = await api<{ clientes: Cliente[] }>("GET", "/api/owner/clientes");
      setClientes(d.clientes);
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar as clientes.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function abrirCliente(a: Cliente) {
    setSelecionado(a);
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

  if (carregando && clientes.length === 0 && !erro) {
    return <p style={{ color: "#57534C" }}>Carregando clientes...</p>;
  }
  if (erro && clientes.length === 0) {
    return <ErroCarregar mensagem={erro} onRetry={carregar} />;
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Clientes</h1>
      <p style={{ color: "#57534C", margin: "0 0 16px" }}>Cliente voltando é o que mantém a agenda cheia.</p>
      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}
      {clientes.map((a) => (
        <button
          key={a.id}
          class="card"
          style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer" }}
          onClick={() => abrirCliente(a)}
        >
          <p style={{ margin: 0, fontWeight: 600 }}>{a.name}</p>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{a.phone}</p>
          {a.cor_esmalte && (
            <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 13 }}>Esmalte: {a.cor_esmalte}</p>
          )}
        </button>
      ))}

      {selecionado && (
        <div class="card" style={{ marginTop: 16 }}>
          <p style={{ margin: 0, fontWeight: 700, fontSize: 18 }}>{selecionado.name}</p>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{selecionado.phone}</p>
          {selecionado.cor_esmalte && (
            <p style={{ margin: "8px 0 0", color: "#4A4640", fontSize: 14 }}>Cor / esmalte: {selecionado.cor_esmalte}</p>
          )}
          {selecionado.preferencias && (
            <p style={{ margin: "4px 0 0", color: "#4A4640", fontSize: 14 }}>Preferências: {selecionado.preferencias}</p>
          )}
          {selecionado.observacoes && (
            <p style={{ margin: "4px 0 0", color: "#4A4640", fontSize: 14 }}>Observações: {selecionado.observacoes}</p>
          )}
          <h3 style={{ fontSize: 16, margin: "16px 0 8px" }}>Pacotes</h3>
          {pacotesCliente.length === 0 && <p style={{ color: "#57534C", fontSize: 14 }}>Nenhum pacote comprado.</p>}
          {pacotesCliente.map((p, i) => (
            <p key={i} style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>
              {p.pacote_nome} · {p.creditos_restantes} créditos · válido até {formatDateInput(p.valido_ate)}
            </p>
          ))}
          <h3 style={{ fontSize: 16, margin: "16px 0 8px" }}>Histórico</h3>
          {historico.length === 0 && <p style={{ color: "#57534C", fontSize: 14 }}>Nenhum serviço ainda.</p>}
          {historico.slice(0, 8).map((h, i) => (
            <p key={i} style={{ margin: "4px 0", color: "#4A4640", fontSize: 14 }}>
              {h.servico_name} · {formatDateInput(h.scheduled_date)} · {h.status}
            </p>
          ))}
          <button
            style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, padding: "12px 0 0", cursor: "pointer" }}
            onClick={() => setSelecionado(null)}
          >
            Fechar
          </button>
        </div>
      )}
    </div>
  );
}

function CaixaTab() {
  const [data, setData] = useState(hojeISO());
  const [caixa, setCaixa] = useState<null | {
    total: number; por_forma: Record<string, number>;
    comissao_por_profissional: Array<{ profissional_id: number; profissional_name: string; comissao: number; atendimentos: number }>;
    servicos: number; produtos: number; sinais: number;
  }>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar(d: string) {
    setErro("");
    setCarregando(true);
    try {
      const c = await api<NonNullable<typeof caixa>>("GET", `/api/owner/caixa?data=${d}`);
      setCaixa(c);
    } catch (e) {
      setCaixa(null);
      setErro((e as Error).message || "Não foi possível carregar o caixa.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(data); }, [data]);

  if (carregando && !caixa) {
    return <p style={{ color: "#57534C" }}>Carregando caixa...</p>;
  }
  if (!caixa && erro) {
    return <ErroCarregar mensagem={erro} onRetry={() => carregar(data)} />;
  }

  return (
    <div>
      <h1 style={{ fontSize: 24, margin: "8px 0 4px" }}>Caixa fechado</h1>
      <div style={{ marginBottom: 16 }}>
        <DateInput
          value={formatDateInput(data)}
          onChange={(v) => {
            const iso = parseDateInput(v);
            if (iso) setData(iso);
          }}
        />
      </div>
      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}
      {caixa && (
        <div>
          <div class="card" style={{ textAlign: "center", marginBottom: 12 }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 32, fontWeight: 700 }}>{formatBRL(caixa.total)}</p>
            <p style={{ margin: 0, color: "#57534C", fontSize: 14 }}>
              {caixa.servicos} serviços · {caixa.produtos} produtos vendidos
            </p>
          </div>
          <h2 style={{ fontSize: 18, margin: "20px 0 12px" }}>Por forma de pagamento</h2>
          {Object.entries(caixa.por_forma).map(([forma, valor]) => (
            <div key={forma} class="card" style={{ marginBottom: 8, display: "flex", justifyContent: "space-between" }}>
              <span style={{ textTransform: "capitalize" }}>{forma}</span>
              <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(valor)}</span>
            </div>
          ))}
          {caixa.sinais > 0 && (
            <div class="card" style={{ marginBottom: 8, display: "flex", justifyContent: "space-between" }}>
              <span>Sinais confirmados</span>
              <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(caixa.sinais)}</span>
            </div>
          )}
          <h2 style={{ fontSize: 18, margin: "20px 0 12px" }}>Comissão por profissional</h2>
          {caixa.comissao_por_profissional.length === 0 && <p style={{ color: "#57534C" }}>Nenhuma comissão neste dia.</p>}
          {caixa.comissao_por_profissional.map((c) => (
            <div key={c.profissional_id} class="card" style={{ marginBottom: 8, display: "flex", justifyContent: "space-between" }}>
              <span>{c.profissional_name} · {c.atendimentos} {c.atendimentos === 1 ? "atendimento" : "atendimentos"}</span>
              <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(c.comissao)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
