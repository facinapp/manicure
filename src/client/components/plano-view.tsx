/** Tela Plano: o mês, o teto, o que continua de graça e o registro manual. */
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import { ErrBanner, ErrorState, LoadingSkeleton, OkBanner, ScreenHeader } from "./ui/states";
import { PlanoVisao } from "./plano-faixa";
import { AssinarThelinkpays, useThelinkpays } from "./assinar-thelinkpays";

export function PlanoView() {
  const tlp = useThelinkpays();
  const [visao, setVisao] = useState<PlanoVisao | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [confirmar, setConfirmar] = useState<null | "pago" | "gratis">(null);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const v = await api<PlanoVisao>("GET", "/api/owner/plano");
      setVisao(v);
    } catch (e) {
      setVisao(null);
      setErro((e as Error).message || "Não foi possível carregar o plano.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function registrar(plano: "pago" | "gratis") {
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      const v = await api<PlanoVisao>("POST", "/api/owner/plano", { plano });
      setVisao(v);
      setConfirmar(null);
      setOk(plano === "pago"
        ? "Plano pago registrado. Nada foi cobrado."
        : "Voltou para o grátis. Nada foi cobrado.");
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  if (carregando && !visao) return <LoadingSkeleton titulo="Abrindo o plano..." linhas={4} />;
  if (!visao) return <ErrorState mensagem={erro || "Não foi possível carregar o plano."} onRetry={carregar} />;

  const teto = visao.teto ?? Math.max(visao.uso, 1);
  const pct = visao.ilimitado ? 100 : Math.max(visao.uso === 0 ? 0 : 4, Math.min(100, Math.round((visao.uso / teto) * 100)));
  const classe = visao.estado === "bloqueado" ? "block" : visao.estado === "carencia" ? "warn" : visao.estado === "pago" ? "pago" : "ok";

  return (
    <div>
      <ScreenHeader
        titulo="Plano"
        subtitulo="Agendamentos concluídos neste mês, na hora de Brasília."
      />
      <ErrBanner mensagem={erro} />
      <OkBanner mensagem={ok} />

      <section class={`plano-hero ${classe}`}>
        <p class="plano-kicker">{visao.mes_label}</p>
        <p class="plano-hero-num">
          {visao.uso}
          {!visao.ilimitado && <span>/{visao.teto}</span>}
        </p>
        <p class="plano-numero-sub">
          {visao.ilimitado ? "Agendamentos concluídos. Sem teto." : "Agendamentos concluídos. Marcar horário não conta."}
        </p>
        <div
          class="plano-meter"
          role="progressbar"
          aria-valuemin={0}
          aria-valuenow={visao.uso}
          aria-valuemax={visao.ilimitado ? Math.max(visao.uso, 1) : (visao.teto ?? 0)}
          aria-label="Agendamentos concluídos neste mês"
        >
          <span class={classe} style={{ width: `${pct}%` }} />
        </div>
      </section>

      {(visao.estado === "carencia" || visao.estado === "bloqueado") && (
        <div class={`plano-note ${classe === "block" ? "block" : "warn"}`} role="status">
          <p>{visao.aviso_painel}</p>
        </div>
      )}

      {visao.estado === "dentro" && (
        <p class="plano-linha-calma">{visao.aviso_painel}</p>
      )}

      <AssinarThelinkpays estado={tlp} />
      <h2 class="plano-secao">Continua no grátis</h2>
      <ul class="plano-lista">
        {visao.gratis.map((item) => (
          <li key={item.nome}>
            <span class="plano-marca-ok" aria-hidden="true" />
            <div>
              <strong>{item.nome}</strong>
              <p>{item.texto}</p>
            </div>
          </li>
        ))}
      </ul>

      <h2 class="plano-secao">Entra no plano pago</h2>
      <ul class="plano-lista">
        {visao.recursos.map((item) => (
          <li key={item.id} class={item.liberado ? "aberto" : "fechado"}>
            <span class={item.liberado ? "plano-marca-ok" : "plano-marca-off"} aria-hidden="true" />
            <div>
              <strong>{item.nome}</strong>
              <p>{item.texto}</p>
            </div>
            <em>{item.liberado ? "Incluso" : "Fechado"}</em>
          </li>
        ))}
      </ul>

      {!tlp?.ligado && (<>
      <section class="plano-proposta">
        <div class="plano-proposta-top">
          <h2>Valores em proposta</h2>
          <span class="plano-selo ok">Sem cobrança</span>
        </div>
        <p class="plano-proposta-aviso">{visao.proposta_aviso}</p>
        <ul>
          {visao.proposta.map((item) => (
            <li key={item.nome}>
              <div>
                <strong>{item.nome}</strong>
                <p>{item.nota}</p>
              </div>
              <span class="font-mono">{item.valor}</span>
            </li>
          ))}
        </ul>
        <p class="plano-proposta-aviso">
          Não há pacote de agendamentos extras. No plano pago a agenda não tem teto.
          {visao.usuarios_extras > 0 && ` Profissionais extras registradas: ${visao.usuarios_extras}.`}
          {visao.unidades_extras > 0 && ` Unidades extras registradas: ${visao.unidades_extras}.`}
        </p>
      </section>

      <section class="plano-registro">
        <h2 class="plano-secao">Registro manual</h2>
        <p class="plano-linha-calma">
          O suporte do facin marca o plano pago depois de combinar com você. Esta tela não cobra e não gera Pix.
        </p>
        {confirmar === null && (
          <div class="touch-row">
            {visao.plano !== "pago" && (
              <button class="btn-primary" type="button" onClick={() => { setConfirmar("pago"); setOk(""); }}>
                Registrar plano pago
              </button>
            )}
            {visao.plano === "pago" && (
              <button class="btn-secondary" type="button" onClick={() => { setConfirmar("gratis"); setOk(""); }}>
                Voltar ao grátis
              </button>
            )}
          </div>
        )}
        {confirmar && (
          <div class="plano-note warn">
            <p>
              {confirmar === "pago"
                ? "Confirmo o registro manual do plano pago. Nenhum valor será debitado."
                : "Confirmo a volta ao grátis. O teto de agendamentos do mês volta a valer. Nada é debitado."}
            </p>
            <div class="touch-row">
              <button class="btn-primary" type="button" disabled={salvando} onClick={() => registrar(confirmar)}>
                {salvando ? "Registrando..." : "Confirmar registro"}
              </button>
              <button class="btn-secondary" type="button" disabled={salvando} onClick={() => setConfirmar(null)}>
                Cancelar
              </button>
            </div>
          </div>
        )}
      </section>
      </>)}
    </div>
  );
}
