/** Faixa do mês: quantos agendamentos já foram concluídos e o que isso muda. */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";

export interface PlanoVisao {
  tenant: string;
  plano: "gratis" | "pago";
  origem: string;
  ativado_em: string | null;
  uso: number;
  teto: number | null;
  ilimitado: boolean;
  mes_label: string;
  estado: "dentro" | "carencia" | "bloqueado" | "pago";
  pode_criar: boolean;
  erro_criacao: string;
  aviso_painel: string;
  marca_facin: boolean;
  marca_linha: string;
  cobranca_ativa: boolean;
  proposta_aviso: string;
  proposta: Array<{ nome: string; valor: string; nota: string }>;
  gratis: Array<{ nome: string; texto: string }>;
  recursos: Array<{ id: string; nome: string; texto: string; liberado: boolean }>;
  usuarios_extras: number;
  unidades_extras: number;
  limite_usuarios: number;
  limite_unidades: number;
  carencia_fim_label: string;
}

const SELO: Record<PlanoVisao["estado"], string> = {
  dentro: "Plano grátis",
  carencia: "72 horas",
  bloqueado: "Teto do mês",
  pago: "Plano pago",
};

export function NotaRecurso(props: { texto: string }) {
  if (!props.texto) return null;
  return (
    <div class="plano-note warn" role="status">
      <p class="plano-note-kicker">No plano pago</p>
      <p>{props.texto}</p>
    </div>
  );
}

export function PlanoFaixa(props: { onAbrir?: () => void; onVisao?: (visao: PlanoVisao) => void }) {
  const [visao, setVisao] = useState<PlanoVisao | null>(null);

  useEffect(() => {
    api<PlanoVisao>("GET", "/api/owner/plano")
      .then((v) => {
        setVisao(v);
        props.onVisao?.(v);
      })
      .catch(() => setVisao(null));
  }, []);

  if (!visao) return <div class="plano-card ok plano-card-loading" aria-hidden="true" />;

  const teto = visao.teto ?? Math.max(visao.uso, 1);
  const pct = visao.ilimitado ? 100 : Math.max(4, Math.min(100, Math.round((visao.uso / teto) * 100)));
  const classe = visao.estado === "bloqueado" ? "block" : visao.estado === "carencia" ? "warn" : visao.estado === "pago" ? "pago" : "ok";
  const numero = visao.ilimitado ? String(visao.uso) : `${visao.uso} de ${visao.teto}`;
  const corpo = (
    <>
      <div class="plano-faixa-top">
        <div>
          <p class="plano-kicker">{visao.mes_label}</p>
          <p class="plano-numero">{numero}</p>
          <p class="plano-numero-sub">{visao.ilimitado ? "concluídos, sem teto" : "agendamentos concluídos"}</p>
        </div>
        <span class={`plano-selo ${classe}`}>{SELO[visao.estado]}</span>
      </div>
      <div
        class="plano-meter"
        role="progressbar"
        aria-valuemin={0}
        aria-valuenow={visao.uso}
        aria-valuemax={visao.ilimitado ? visao.uso : (visao.teto ?? 0)}
        aria-label="Agendamentos concluídos neste mês"
      >
        <span class={classe} style={{ width: `${pct}%` }} />
      </div>
      <p class="plano-aviso">{visao.aviso_painel}</p>
      {props.onAbrir && <p class="plano-abrir">Ver o plano</p>}
    </>
  );

  if (props.onAbrir) {
    return (
      <button class={`plano-card ${classe}`} type="button" onClick={props.onAbrir}>
        {corpo}
      </button>
    );
  }
  return <div class={`plano-card ${classe}`}>{corpo}</div>;
}
