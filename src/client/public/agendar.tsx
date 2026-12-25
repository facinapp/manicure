/** Agenda pública em 3 passos: serviço, horário, seus dados. */
import { useEffect, useState } from "preact/hooks";
import { api, type Servico, type Profissional, type Agendamento } from "../api";

function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function formatPhone(value: string): string {
  const d = value.replace(/\D/g, "").slice(0, 11);
  if (d.length === 0) return "";
  if (d.length <= 2) return `(${d}`;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

function formatDate(value: string): string {
  const d = value.replace(/\D/g, "").slice(0, 8);
  if (d.length === 0) return "";
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}

function parseDateBR(value: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function formatISODateBR(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

interface Slot {
  hora: string;
  profissionais: { id: number; name: string }[];
}

export function Agendar() {
  const params = new URLSearchParams(window.location.search);
  const tenantParam = params.get("tenant") ?? "";
  const [passo, setPasso] = useState(1);
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [profissionais, setProfissionais] = useState<Profissional[]>([]);
  const [servicoId, setServicoId] = useState(0);
  const [profissionalId, setProfissionalId] = useState(0);
  const [data, setData] = useState("");
  const [slots, setSlots] = useState<Slot[]>([]);
  const [hora, setHora] = useState("");
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [email, setEmail] = useState("");
  const [observacoes, setObservacoes] = useState("");
  const [termo, setTermo] = useState(false);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [sucesso, setSucesso] = useState<null | {
    identifier: string;
    total: number; sinal_valor: number; pix_payload: string; booking: Agendamento | null;
    marca_facin?: boolean; marca_linha?: string;
  }>(null);
  const [gestao, setGestao] = useState(false);
  const [meus, setMeus] = useState<Agendamento[]>([]);
  const [telefoneGestao, setTelefoneGestao] = useState("");
  const [codigoGestao, setCodigoGestao] = useState("");
  const [marca, setMarca] = useState(true);
  const [agendaFechada, setAgendaFechada] = useState(false);
  const [avisoAgenda, setAvisoAgenda] = useState("");

  const qs = tenantParam ? `?tenant=${encodeURIComponent(tenantParam)}` : "";

  useEffect(() => {
    api<{ marca_facin?: boolean; aceita_horario_novo?: boolean; aviso_agenda?: string }>("GET", `/api/public/loja${qs}`)
      .then((loja) => {
        setMarca(loja.marca_facin !== false);
        setAgendaFechada(loja.aceita_horario_novo === false);
        setAvisoAgenda(loja.aviso_agenda ?? "");
      })
      .catch(() => {});
    api<{ servicos: Servico[] }>("GET", `/api/public/servicos${qs}`)
      .then((d) => setServicos(d.servicos))
      .catch((e) => setErro(e.message));
  }, []);

  async function carregarProfissionais(servico: number) {
    try {
      const d = await api<{ profissionais: Profissional[] }>(
        "GET",
        `/api/public/profissionais?servico_id=${servico}${tenantParam ? `&tenant=${encodeURIComponent(tenantParam)}` : ""}`,
      );
      setProfissionais(d.profissionais);
    } catch {
      setProfissionais([]);
    }
  }

  async function buscarHorarios(servico: number, profissional: number, dataBR: string) {
    const iso = parseDateBR(dataBR);
    if (!iso) return;
    setCarregando(true);
    setErro("");
    try {
      const d = await api<{ horarios: Slot[] }>(
        "GET",
        `/api/public/disponibilidade?servico_id=${servico}&profissional_id=${profissional}&data=${iso}${tenantParam ? `&tenant=${encodeURIComponent(tenantParam)}` : ""}`,
      );
      setSlots(d.horarios);
    } catch (e) {
      setErro((e as Error).message);
      setSlots([]);
    } finally {
      setCarregando(false);
    }
  }

  function escolherServico(id: number) {
    setServicoId(id);
    setProfissionalId(0);
    setHora("");
    setSlots([]);
    carregarProfissionais(id);
    setPasso(2);
  }

  async function confirmar() {
    setErro("");
    setCarregando(true);
    try {
      const iso = parseDateBR(data);
      if (!iso) throw new Error("Data inválida.");
      const d = await api<{
        identifier: string;
        total: number; sinal_valor: number; pix_payload: string; booking: Agendamento | null;
      }>("POST", `/api/public/agendamentos${qs}`, {
        nome, telefone, email: email || undefined,
        servico_id: servicoId, profissional_id: profissionalId,
        data: iso, hora, observacoes, termo_aceito: termo,
      });
      setSucesso(d);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  const servico = servicos.find((a) => a.id === servicoId);
  const profissional = profissionais.find((p) => p.id === profissionalId);

  // Consulta um horário pelo código E pelo telefone (não existe lista só
  // pelo telefone: qualquer um que soubesse o número veria os horários).
  async function carregarMeus(codigo = codigoGestao, tel = telefoneGestao) {
    setErro("");
    setCarregando(true);
    try {
      const d = await api<{ agendamento: Agendamento }>(
        "POST",
        `/api/public/agendamentos/${encodeURIComponent(codigo.trim().toUpperCase())}/consultar${qs}`,
        { telefone: tel },
      );
      setMeus(d.agendamento ? [d.agendamento] : []);
      setGestao(true);
    } catch (e) {
      setMeus([]);
      setGestao(true);
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  async function cancelarPublico(identifier: string) {
    setErro("");
    setCarregando(true);
    try {
      await api("POST", `/api/public/agendamentos/${encodeURIComponent(identifier)}/cancelar${qs}`, {
        telefone: telefoneGestao,
      });
      await carregarMeus(identifier, telefoneGestao);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  if (sucesso && !gestao) {
    return (
      <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px" }}>
        {sucesso.marca_facin !== false && (
          <p style={{ fontWeight: 700, fontSize: 28, color: "#12663D", margin: "24px 0 8px" }}>facin</p>
        )}
        <h1 style={{ fontSize: 28, margin: "0 0 8px" }}>Horário marcado</h1>
        <p style={{ color: "#4A4640", fontSize: 17 }}>
          Seu horário está reservado. A manicure confirma por WhatsApp.
        </p>
        <div class="card" style={{ marginTop: 20 }}>
          <p style={{ margin: 0, color: "#57534C", fontSize: 14 }}>Seu código</p>
          <p class="font-mono" style={{ margin: "4px 0 0", fontSize: 24, fontWeight: 700 }}>{sucesso.identifier}</p>
          {sucesso.booking && (
            <p style={{ margin: "12px 0 0", color: "#4A4640" }}>
              {sucesso.booking.servico_name} com {sucesso.booking.profissional_name}, {formatISODateBR(sucesso.booking.scheduled_date)} às {sucesso.booking.start_time}
            </p>
          )}
          <p style={{ margin: "8px 0 0", color: "#4A4640" }}>
            {`Total: ${formatBRL(sucesso.total)}. Pague na manicure; se você tem pacote, ela desconta no atendimento.`}
          </p>
        </div>
        {sucesso.pix_payload && (
          <div class="card" style={{ marginTop: 12 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>Sinal via Pix: {formatBRL(sucesso.sinal_valor)}</p>
            <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 14 }}>
              Copie o código e pague no aplicativo do seu banco.
            </p>
            <p class="font-mono" style={{ margin: "12px 0 0", fontSize: 12, wordBreak: "break-all", color: "#57534C" }}>
              {sucesso.pix_payload}
            </p>
            <button
              class="btn-secondary"
              style={{ marginTop: 12 }}
              onClick={() => navigator.clipboard?.writeText(sucesso.pix_payload)}
            >
              Copiar código Pix
            </button>
          </div>
        )}
        <button
          class="btn-secondary"
          style={{ marginTop: 16 }}
          onClick={() => {
            setTelefoneGestao(telefone);
            setCodigoGestao(sucesso.identifier);
            carregarMeus(sucesso.identifier, telefone);
          }}
        >
          Ver ou cancelar este horário
        </button>
        <a href={`/agendar${qs}`} class="btn-primary" style={{ textDecoration: "none", marginTop: 12 }}>
          Agendar outro horário
        </a>
        <p style={{ marginTop: 16, textAlign: "center" }}>
          <a href={tenantParam ? `/p/${encodeURIComponent(tenantParam)}` : "/"} style={{ color: "#12663D" }}>Voltar</a>
        </p>
        {sucesso.marca_facin !== false && sucesso.marca_linha && (
          <p class="marca-linha">{sucesso.marca_linha}</p>
        )}
      </div>
    );
  }

  if (gestao) {
    return (
      <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px" }}>
        {marca && (
          <p style={{ fontWeight: 700, fontSize: 28, color: "#12663D", margin: "24px 0 8px" }}>facin</p>
        )}
        <h1 style={{ fontSize: 28, margin: "0 0 8px" }}>Seus horários</h1>
        <p style={{ color: "#57534C", margin: "0 0 16px" }}>Consulte ou cancele com o código do horário e o telefone usado no agendamento.</p>
        {erro && (
          <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>
            {erro}
          </p>
        )}
        <label class="label" htmlFor="codigo-gestao">Código do horário</label>
        <input
          id="codigo-gestao"
          class="field"
          placeholder="AGD-123-K7Q2MX"
          value={codigoGestao}
          onInput={(e) => setCodigoGestao((e.target as HTMLInputElement).value)}
        />
        <label class="label" htmlFor="tel-gestao">Telefone com DDD</label>
        <input
          id="tel-gestao"
          class="field"
          inputMode="tel"
          placeholder="(00) 00000-0000"
          value={telefoneGestao}
          onInput={(e) => setTelefoneGestao(formatPhone((e.target as HTMLInputElement).value))}
        />
        <button class="btn-secondary" style={{ marginTop: 12 }} disabled={carregando} onClick={() => carregarMeus()}>
          {carregando ? "Buscando..." : "Buscar horário"}
        </button>
        {meus.length === 0 && !erro && <p style={{ color: "#57534C", marginTop: 16 }}>Nenhum horário encontrado.</p>}
        {meus.map((b) => (
          <div key={b.identifier} class="card" style={{ marginTop: 12 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{b.servico_name} · {b.identifier}</p>
            <p style={{ margin: "6px 0 0", color: "#4A4640", fontSize: 14 }}>
              {formatISODateBR(b.scheduled_date)} às {b.start_time} · {b.status}
            </p>
            {(b.status === "agendado" || b.status === "confirmado") && (
              <button class="btn-secondary" style={{ marginTop: 12, height: 44 }} disabled={carregando} onClick={() => cancelarPublico(b.identifier)}>
                Cancelar horário
              </button>
            )}
          </div>
        ))}
        <button
          style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, marginTop: 20, cursor: "pointer", width: "100%" }}
          onClick={() => setGestao(false)}
        >
          Voltar
        </button>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px" }}>
      {marca && (
        <p style={{ fontWeight: 700, fontSize: 28, color: "#12663D", margin: "24px 0 4px" }}>facin</p>
      )}
      <h1 style={{ fontSize: 28, margin: "0 0 4px" }}>Agende seu horário</h1>
      {agendaFechada && avisoAgenda && (
        <p style={{ color: "#78440A", background: "#FBF0D9", border: "1px solid #D6A146", borderRadius: 12, padding: 12 }}>
          {avisoAgenda}
        </p>
      )}
      <p style={{ color: "#57534C", margin: "0 0 20px" }}>
        {passo === 1 && "1 Serviço"}
        {passo === 2 && "2 Horário"}
        {passo === 3 && "3 Seus dados"}
      </p>

      {erro && (
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>
          {erro}
        </p>
      )}

      {passo === 1 && (
        <div>
          <p style={{ color: "#4A4640" }}>Qual serviço você quer?</p>
          {servicos.map((a) => (
            <button
              key={a.id}
              class="card"
              style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 12, cursor: "pointer" }}
              onClick={() => escolherServico(a.id)}
            >
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <div>
                  <p style={{ margin: 0, fontWeight: 600, fontSize: 17 }}>{a.name}</p>
                  <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{a.description}</p>
                  <p style={{ margin: "8px 0 0", color: "#57534C", fontSize: 14 }}>{a.duration} min</p>
                </div>
                <p class="font-mono" style={{ margin: 0, fontWeight: 700, whiteSpace: "nowrap" }}>{formatBRL(a.price)}</p>
              </div>
            </button>
          ))}
        </div>
      )}

      {passo === 2 && servico && (
        <div>
          <div class="card" style={{ marginBottom: 16 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{servico.name}</p>
            <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
              {servico.duration} min · {formatBRL(servico.price)}
            </p>
            <button
              style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, padding: "8px 0 0", cursor: "pointer" }}
              onClick={() => setPasso(1)}
            >
              Trocar de serviço
            </button>
          </div>

          <label class="label" htmlFor="profissional">Profissional</label>
          <select
            id="profissional"
            class="field"
            value={profissionalId}
            onChange={(e) => {
              const id = Number((e.target as HTMLSelectElement).value);
              setProfissionalId(id);
              setHora("");
              if (data) buscarHorarios(servicoId, id, data);
            }}
          >
            <option value={0}>Qualquer profissional</option>
            {profissionais.map((p) => (
              <option key={p.id} value={p.id}>{p.name} · {p.title}</option>
            ))}
          </select>

          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="data">Data</label>
            <input
              id="data"
              class="field"
              inputMode="numeric"
              placeholder="DD/MM/AAAA"
              value={data}
              onInput={(e) => {
                const v = formatDate((e.target as HTMLInputElement).value);
                setData(v);
                setHora("");
                if (v.length === 10) buscarHorarios(servicoId, profissionalId, v);
              }}
            />
          </div>

          {carregando && <p style={{ color: "#57534C" }}>Buscando horários...</p>}
          {slots.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <p class="label">Horários livres</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {slots.map((s) => (
                  <button
                    key={s.hora}
                    class="font-mono"
                    style={{
                      height: 52, minWidth: 88, borderRadius: 12, cursor: "pointer",
                      border: hora === s.hora ? "2px solid #12663D" : "1px solid #B5AEA0",
                      background: hora === s.hora ? "#E3F1EA" : "#FAF8F4",
                      fontWeight: 600, fontSize: 15,
                    }}
                    onClick={() => {
                      setHora(s.hora);
                      if (profissionalId === 0 && s.profissionais[0]) {
                        setProfissionalId(s.profissionais[0].id);
                      }
                    }}
                  >
                    {s.hora}
                  </button>
                ))}
              </div>
            </div>
          )}
          {data.length === 10 && !carregando && slots.length === 0 && (
            <p style={{ color: "#57534C" }}>Sem horário livre neste dia. Tente outra data.</p>
          )}

          <button
            class="btn-primary"
            style={{ marginTop: 20 }}
            disabled={!hora}
            onClick={() => setPasso(3)}
          >
            Continuar
          </button>
        </div>
      )}

      {passo === 3 && servico && (
        <div>
          <div class="card" style={{ marginBottom: 16 }}>
            <p style={{ margin: 0, fontWeight: 600 }}>{servico.name}{profissional ? ` com ${profissional.name}` : ""}</p>
            <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>
              {formatISODateBR(parseDateBR(data) ?? "")} às {hora} · {formatBRL(servico.price)}
            </p>
            <button
              style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, padding: "8px 0 0", cursor: "pointer" }}
              onClick={() => setPasso(2)}
            >
              Trocar o horário
            </button>
          </div>

          <label class="label" htmlFor="nome">Seu nome</label>
          <input
            id="nome"
            class="field"
            placeholder="Nome completo"
            value={nome}
            onInput={(e) => setNome((e.target as HTMLInputElement).value)}
          />

          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="telefone">Telefone com DDD</label>
            <input
              id="telefone"
              class="field"
              inputMode="tel"
              placeholder="(00) 00000-0000"
              value={telefone}
              onInput={(e) => setTelefone(formatPhone((e.target as HTMLInputElement).value))}
            />
          </div>

          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="email">E-mail (opcional)</label>
            <input
              id="email"
              class="field"
              inputMode="email"
              placeholder="seu@email.com"
              value={email}
              onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
            />
          </div>

          <div style={{ marginTop: 16 }}>
            <label class="label" htmlFor="obs">Observações (opcional)</label>
            <input
              id="obs"
              class="field"
              placeholder="Cor do esmalte, alergia, unha fraca..."
              value={observacoes}
              onInput={(e) => setObservacoes((e.target as HTMLInputElement).value)}
            />
          </div>

          <label style={{ display: "flex", gap: 10, marginTop: 20, alignItems: "flex-start", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={termo}
              onChange={(e) => setTermo((e.target as HTMLInputElement).checked)}
              style={{ width: 20, height: 20, marginTop: 2, accentColor: "#12663D" }}
            />
            <span style={{ fontSize: 14, color: "#4A4640" }}>
              Li e aceito o termo: informo à profissional qualquer alergia ou limitação antes do atendimento.
            </span>
          </label>

          <button class="btn-primary" style={{ marginTop: 20 }} disabled={carregando || !termo || agendaFechada} onClick={confirmar}>
            {carregando ? "Confirmando..." : "Confirmar agendamento"}
          </button>
        </div>
      )}

      <p style={{ marginTop: 24, textAlign: "center", color: "#57534C", fontSize: 14 }}>
        <a href={tenantParam ? `/p/${encodeURIComponent(tenantParam)}` : "/"} style={{ color: "#12663D" }}>Voltar</a>
      </p>
    </div>
  );
}
