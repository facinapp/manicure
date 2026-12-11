/** Tela Caixa — receita do dia, formas de pagamento e comissões. */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { formatBRL, hojeISO } from "../lib/format";
import { DateInput, formatDateInput, parseDateInput } from "./date-input";
import { EmptyState, ErrBanner, ErrorState, LoadingSkeleton, ScreenHeader } from "./ui/states";

type Caixa = {
  total: number;
  por_forma: Record<string, number>;
  comissao_por_profissional: Array<{ profissional_id: number; profissional_name: string; comissao: number; atendimentos: number }>;
  servicos: number;
  produtos: number;
  sinais: number;
};

export function CaixaView() {
  const [data, setData] = useState(hojeISO());
  const [caixa, setCaixa] = useState<Caixa | null>(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar(d: string) {
    setErro("");
    setCarregando(true);
    try {
      const c = await api<Caixa>("GET", `/api/owner/caixa?data=${d}`);
      setCaixa(c);
    } catch (e) {
      setCaixa(null);
      setErro((e as Error).message || "Não foi possível carregar o caixa.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(data); }, [data]);

  if (carregando && !caixa) return <LoadingSkeleton titulo="Fechando o caixa..." linhas={3} />;
  if (!caixa && erro) return <ErrorState mensagem={erro} onRetry={() => carregar(data)} />;

  const semMovimento = caixa && caixa.total === 0 && caixa.servicos === 0 && caixa.produtos === 0;

  return (
    <div>
      <ScreenHeader
        titulo="Caixa"
        subtitulo="Entradas do dia, por forma de pagamento e comissão. O caixa do dia fica liberado. Fechamento de vários dias entra no plano pago."
      />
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

      {semMovimento && (
        <EmptyState
          titulo="Caixa zerado neste dia"
          texto="Quando um atendimento for concluído ou um produto for vendido, o valor entra aqui."
        />
      )}

      {caixa && !semMovimento && (
        <div>
          <div class="card" style={{ textAlign: "center", marginBottom: 12 }}>
            <p class="font-mono" style={{ margin: 0, fontSize: 32, fontWeight: 700 }}>{formatBRL(caixa.total)}</p>
            <p style={{ margin: 0, color: "var(--color-text-muted)", fontSize: 14 }}>
              {caixa.servicos} serviços · {caixa.produtos} produtos vendidos
            </p>
          </div>
          <h2 style={{ fontSize: 18, margin: "20px 0 12px" }}>Por forma de pagamento</h2>
          {Object.keys(caixa.por_forma).length === 0 && (
            <p style={{ color: "var(--color-text-muted)" }}>Nenhum pagamento registrado.</p>
          )}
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
          {caixa.comissao_por_profissional.length === 0 && (
            <p style={{ color: "var(--color-text-muted)" }}>Nenhuma comissão neste dia.</p>
          )}
          {caixa.comissao_por_profissional.map((c) => (
            <div key={c.profissional_id} class="card" style={{ marginBottom: 8, display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span>{c.profissional_name} · {c.atendimentos} {c.atendimentos === 1 ? "atendimento" : "atendimentos"}</span>
              <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(c.comissao)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
