/** Tela Lembretes — fila do WhatsApp e hora de voltar. */
import { useEffect, useState } from "preact/hooks";
import { api, type FilaItem } from "../api";
import { formatDateInput } from "./date-input";
import { EmptyState, ErrBanner, ErrorState, LoadingSkeleton, OkBanner, ScreenHeader } from "./ui/states";
import { NotaRecurso } from "./plano-faixa";

type RetornoItem = {
  cliente_id: number;
  cliente_name: string;
  cliente_phone: string;
  ultima_visita: string;
  dias_sem_visita: number;
  mensagem: string;
  whatsapp_link: string;
};

export function LembretesView() {
  const [fila, setFila] = useState<FilaItem[]>([]);
  const [retorno, setRetorno] = useState<RetornoItem[]>([]);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [pronta, setPronta] = useState(false);
  const [horaFechada, setHoraFechada] = useState("");

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const f = await api<{ fila: FilaItem[] }>("GET", "/api/lembretes");
      setFila(f.fila);
      try {
        const ret = await api<{ lista: RetornoItem[] }>("GET", "/api/retencao/retorno");
        setRetorno(ret.lista);
        setHoraFechada("");
      } catch (e) {
        setRetorno([]);
        setHoraFechada((e as Error).message);
      }
      setPronta(true);
    } catch (e) {
      setPronta(false);
      setErro((e as Error).message || "Não foi possível carregar os lembretes.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function marcarEnviado(id: number) {
    setErro("");
    setOk("");
    try {
      await api("POST", `/api/lembretes/${id}/enviado`);
      setOk("Marcado como enviado.");
      await carregar();
    } catch (e) {
      setErro((e as Error).message);
    }
  }

  if (carregando && !pronta) return <LoadingSkeleton titulo="Montando a fila..." linhas={3} />;
  if (!pronta && erro) return <ErrorState mensagem={erro} onRetry={carregar} />;

  const confirmacoes = fila.filter((f) => f.tipo === "confirmacao" && f.status === "pendente");
  const lembretes = fila.filter((f) => f.tipo === "lembrete" && f.status === "pendente");
  const pendentes = [...confirmacoes, ...lembretes];
  const tudoVazio = pendentes.length === 0 && retorno.length === 0 && !horaFechada;

  return (
    <div>
      <ScreenHeader
        titulo="Lembretes"
        subtitulo="Confirmações e retornos para avisar no WhatsApp."
      />
      <ErrBanner mensagem={erro} />
      <OkBanner mensagem={ok} />

      {tudoVazio && (
        <EmptyState
          titulo="Nada pendente"
          texto="Quando houver confirmação ou cliente sumida, a mensagem aparece aqui pronta para o WhatsApp."
        />
      )}

      <h2 style={{ fontSize: 18, margin: "8px 0 12px" }}>Fila do WhatsApp</h2>
      {pendentes.length === 0 && !tudoVazio && (
        <p style={{ color: "var(--color-text-muted)" }}>Nada pendente para enviar.</p>
      )}
      {pendentes.map((f) => (
        <div key={f.id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>
            {f.cliente_name} · {f.identifier}
          </p>
          <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 13 }}>
            {f.tipo === "confirmacao" ? "Confirmação" : "Lembrete"}
          </p>
          <p style={{ margin: "6px 0", color: "var(--color-text-secondary)", fontSize: 14 }}>{f.mensagem}</p>
          <div class="touch-row">
            <a href={f.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none", flex: 1 }}>
              Enviar no WhatsApp
            </a>
            <button class="btn-secondary" style={{ flex: 1 }} onClick={() => marcarEnviado(f.id)}>
              Marcar enviado
            </button>
          </div>
        </div>
      ))}

      <h2 style={{ fontSize: 18, margin: "24px 0 12px" }}>Hora de voltar</h2>
      {horaFechada && <NotaRecurso texto={horaFechada} />}
      {retorno.length === 0 && !tudoVazio && !horaFechada && (
        <p style={{ color: "var(--color-text-muted)" }}>Ninguém sumido por aqui.</p>
      )}
      {retorno.map((r) => (
        <div key={r.cliente_id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{r.cliente_name}</p>
          <p style={{ margin: "4px 0", color: "var(--color-text-secondary)", fontSize: 14 }}>
            Última visita {formatDateInput(r.ultima_visita)} · {r.dias_sem_visita} dias sem aparecer
          </p>
          {r.mensagem && <p style={{ margin: "4px 0", color: "var(--color-text-secondary)", fontSize: 14 }}>{r.mensagem}</p>}
          {r.whatsapp_link && (
            <a href={r.whatsapp_link} target="_blank" rel="noreferrer" class="btn-primary" style={{ textDecoration: "none" }}>
              Chamar no WhatsApp
            </a>
          )}
        </div>
      ))}
    </div>
  );
}
