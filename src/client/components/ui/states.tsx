/** Primitivas de estado compartilhadas do painel. */
import type { ComponentChildren } from "preact";

export function LoadingSkeleton(props: { linhas?: number; titulo?: string }) {
  const n = props.linhas ?? 3;
  return (
    <div aria-busy="true" aria-live="polite">
      {props.titulo && <p class="screen-kicker">{props.titulo}</p>}
      {Array.from({ length: n }, (_, i) => (
        <div key={i} class="skeleton-card" style={{ marginBottom: 12 }}>
          <div class="skeleton-line" style={{ width: "55%" }} />
          <div class="skeleton-line" style={{ width: "80%", marginTop: 10 }} />
          <div class="skeleton-line" style={{ width: "40%", marginTop: 10 }} />
        </div>
      ))}
    </div>
  );
}

export function ErrorState(props: { mensagem: string; onRetry: () => void }) {
  return (
    <div class="state-box state-error" role="alert">
      <p style={{ margin: 0, fontWeight: 600 }}>Não deu para carregar</p>
      <p style={{ margin: "8px 0 0", color: "var(--color-error-text)", fontSize: 15 }}>
        {props.mensagem || "Confira a conexão e tente de novo."}
      </p>
      <button class="btn-primary" style={{ marginTop: 16 }} onClick={props.onRetry}>
        Tentar de novo
      </button>
    </div>
  );
}

export function EmptyState(props: {
  titulo: string;
  texto: string;
  acao?: string;
  onAcao?: () => void;
}) {
  return (
    <div class="state-box state-empty">
      <p style={{ margin: 0, fontWeight: 700, fontSize: 18 }}>{props.titulo}</p>
      <p style={{ margin: "8px 0 0", color: "var(--color-text-muted)", fontSize: 15, lineHeight: 1.45 }}>
        {props.texto}
      </p>
      {props.acao && props.onAcao && (
        <button class="btn-primary" style={{ marginTop: 16 }} onClick={props.onAcao}>
          {props.acao}
        </button>
      )}
    </div>
  );
}

export function OkBanner(props: { mensagem: string }) {
  if (!props.mensagem) return null;
  return (
    <p class="banner-ok" role="status">{props.mensagem}</p>
  );
}

export function ErrBanner(props: { mensagem: string }) {
  if (!props.mensagem) return null;
  return (
    <p class="banner-err" role="alert">{props.mensagem}</p>
  );
}

export function ScreenHeader(props: { titulo: string; subtitulo?: string; acao?: ComponentChildren }) {
  return (
    <div class="screen-header">
      <div style={{ flex: 1, minWidth: 0 }}>
        <h1 class="screen-title">{props.titulo}</h1>
        {props.subtitulo && <p class="screen-sub">{props.subtitulo}</p>}
      </div>
      {props.acao}
    </div>
  );
}
