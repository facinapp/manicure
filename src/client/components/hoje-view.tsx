/** Tela Hoje — resumo do dia, próximos horários e ações rápidas. */
import { useEffect, useState } from "preact/hooks";
import { api, type Agendamento } from "../api";
import { formatBRL, hojeISO, statusPill } from "../lib/format";
import { DateInput, formatDateInput, parseDateInput } from "./date-input";
import { EmptyState, ErrBanner, ErrorState, LoadingSkeleton, OkBanner, ScreenHeader } from "./ui/states";
import { PlanoFaixa } from "./plano-faixa";

export function HojeView(props: { onIrAgenda?: () => void; onIrLembretes?: () => void; onIrPlano?: () => void }) {
  const [data, setData] = useState(hojeISO());
  const [resumo, setResumo] = useState<null | {
    total: number; por_status: Record<string, number>; receita: number; proximos: Agendamento[];
  }>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [forma, setForma] = useState<Record<number, string>>({});
  const [carregando, setCarregando] = useState(true);

  async function carregar(d: string) {
    setErro("");
    setCarregando(true);
    try {
      const r = await api<{ total: number; por_status: Record<string, number>; receita: number; proximos: Agendamento[] }>(
        "GET", `/api/owner/resumo?data=${d}`,
      );
      setResumo(r);
    } catch (e) {
      setResumo(null);
      setErro((e as Error).message || "Não foi possível carregar o dia.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(data); }, [data]);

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
      await carregar(data);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  // Horário do link público sai avulso: o pacote da cliente só é gasto aqui,
  // por quem conhece a cliente.
  async function descontarPacote(id: number) {
    setErro("");
    setOk("");
    try {
      await api("POST", `/api/owner/agendamentos/${id}/usar-pacote`);
      setOk("Descontado do pacote da cliente.");
      await carregar(data);
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && !resumo) return <LoadingSkeleton titulo="Montando o dia..." linhas={4} />;
  if (!resumo && erro) return <ErrorState mensagem={erro} onRetry={() => carregar(data)} />;

  return (
    <div>
      <ScreenHeader
        titulo="Hoje"
        subtitulo="O que acontece na manicure neste dia."
        acao={
          <button class="btn-secondary" style={{ width: "auto", padding: "0 14px", height: 48 }} onClick={props.onIrAgenda}>
            Agenda
          </button>
        }
      />

      <PlanoFaixa onAbrir={props.onIrPlano} />

      <div style={{ marginBottom: 16 }}>
        <DateInput
          key={data}
          value={formatDateInput(data)}
          onChange={(v) => {
            const iso = parseDateInput(v);
            if (iso) setData(iso);
          }}
        />
      </div>

      <ErrBanner mensagem={erro} />
      <OkBanner mensagem={ok} />

      {resumo && (
        <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
          <div class="card" style={{ flex: 1, textAlign: "center" }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{resumo.total}</p>
            <p style={{ margin: 0, color: "var(--color-text-muted)", fontSize: 13 }}>horários</p>
          </div>
          <div class="card" style={{ flex: 1, textAlign: "center" }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 24, fontWeight: 700 }}>{formatBRL(resumo.receita)}</p>
            <p style={{ margin: 0, color: "var(--color-text-muted)", fontSize: 13 }}>receita</p>
          </div>
        </div>
      )}

      <div class="touch-row" style={{ marginBottom: 16 }}>
        <button class="btn-secondary" onClick={props.onIrAgenda}>Novo horário</button>
        <button class="btn-secondary" onClick={props.onIrLembretes}>Lembretes</button>
      </div>

      <h2 style={{ fontSize: 18, margin: "8px 0 12px" }}>Próximos</h2>
      {resumo?.proximos.length === 0 && (
        <EmptyState
          titulo="Nada neste dia"
          texto="Quando houver manicure ou pedicure marcadas, elas aparecem aqui. Você também pode criar pela Agenda."
          acao="Abrir agenda"
          onAcao={props.onIrAgenda}
        />
      )}
      {resumo?.proximos.map((b) => {
        const pill = statusPill(b.status);
        return (
          <div key={b.id} class="card" style={{ marginBottom: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{b.cliente_name}</p>
              <span class="pill" style={{ background: pill.bg, color: pill.color }}>{pill.label}</span>
            </div>
            <p style={{ margin: "6px 0 0", color: "var(--color-text-secondary)", fontSize: 14 }}>
              {b.servico_name} com {b.profissional_name}
            </p>
            <p class="font-mono" style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>
              {b.start_time} às {b.end_time} · {formatBRL(b.total)}
              {b.credito_origem && b.credito_origem !== "avulso" ? ` · ${b.credito_origem}` : ""}
            </p>
            <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 13 }}>Código {b.identifier}</p>
            {b.sinal_status === "pendente" && (
              <p style={{ margin: "8px 0 0", color: "var(--color-warn-text)", background: "var(--color-warn-bg)", borderRadius: 8, padding: "8px 10px", fontSize: 14 }}>
                Sinal de {formatBRL(b.sinal_valor)} aguardando confirmação.
                <button
                  class="btn-ghost"
                  style={{ marginLeft: 8, padding: 0, minHeight: 0, color: "var(--color-warn-text)" }}
                  onClick={async () => {
                    await api("POST", `/api/owner/agendamentos/${b.id}/sinal-confirmado`);
                    await carregar(data);
                  }}
                >
                  Confirmar recebimento
                </button>
              </p>
            )}
            <div class="touch-row">
              {b.status === "agendado" && (
                <button class="btn-secondary" onClick={() => mudarStatus(b.id, "confirmado")}>Confirmar</button>
              )}
              {b.status === "confirmado" && (
                <>
                  <select
                    class="field"
                    style={{ flex: 1, minWidth: 120 }}
                    value={forma[b.id] ?? ""}
                    onChange={(e) => setForma({ ...forma, [b.id]: (e.target as HTMLSelectElement).value })}
                  >
                    <option value="">Pagamento...</option>
                    <option value="pix">Pix</option>
                    <option value="dinheiro">Dinheiro</option>
                    <option value="cartao">Cartão</option>
                  </select>
                  <button class="btn-primary" style={{ flex: 1 }} onClick={() => mudarStatus(b.id, "concluido")}>Concluir</button>
                </>
              )}
              {(b.status === "agendado" || b.status === "confirmado") && b.credito_origem !== "pacote" && b.origem === "agendamento_publico" && (
                <button class="btn-secondary" onClick={() => descontarPacote(b.id)}>Descontar do pacote</button>
              )}
              {(b.status === "agendado" || b.status === "confirmado") && (
                <button class="btn-secondary" onClick={() => mudarStatus(b.id, "cancelado")}>Cancelar</button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
