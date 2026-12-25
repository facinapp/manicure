/** Tela Ajustes — horários, antecedência, lembretes e sinal. */
import { useEffect, useState } from "preact/hooks";
import { api, setToken } from "../api";
import { ErrBanner, ErrorState, LoadingSkeleton, OkBanner, ScreenHeader } from "./ui/states";

interface DiaHorario {
  aberto: boolean;
  inicio: string;
  fim: string;
}

interface Settings {
  nome: string;
  whatsapp: string;
  endereco: string;
  antecedencia_minima_min: number;
  intervalo_min: number;
  horarios: Record<string, DiaHorario>;
  lembrete_janelas: number[];
  retorno_dias: number;
  sinal_tipo: string;
  sinal_valor: number;
  pix_chave: string;
  pix_nome: string;
  pix_cidade: string;
  dias_semana: string[];
}

const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

export function SettingsView() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const d = await api<Settings>("GET", "/api/settings");
      setSettings(d);
    } catch (e) {
      setSettings(null);
      setErro((e as Error).message || "Não foi possível carregar as configurações.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  async function salvar() {
    if (!settings) return;
    setErro("");
    setOk("");
    setSalvando(true);
    try {
      await api("PUT", "/api/settings", settings);
      setOk("Configurações salvas.");
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  if (carregando && !settings) return <LoadingSkeleton titulo="Carregando ajustes..." linhas={4} />;
  if (!settings) return <ErrorState mensagem={erro || "Não foi possível carregar as configurações."} onRetry={carregar} />;

  return (
    <div>
      <ScreenHeader
        titulo="Ajustes"
        subtitulo="Nome, horários, lembretes e sinal da manicure."
      />
      <ErrBanner mensagem={erro} />
      <OkBanner mensagem={ok} />

      <h3 style={{ fontSize: 18, margin: "8px 0 12px" }}>A manicure</h3>
      <label class="label" htmlFor="cfg-nome">Nome</label>
      <input id="cfg-nome" class="field" value={settings.nome} onInput={(e) => setSettings({ ...settings, nome: (e.target as HTMLInputElement).value })} />
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="cfg-wa">WhatsApp</label>
        <input id="cfg-wa" class="field" inputMode="tel" placeholder="(00) 00000-0000" value={settings.whatsapp} onInput={(e) => setSettings({ ...settings, whatsapp: (e.target as HTMLInputElement).value })} />
      </div>
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="cfg-end">Endereço</label>
        <input id="cfg-end" class="field" placeholder="Rua, número, bairro" value={settings.endereco} onInput={(e) => setSettings({ ...settings, endereco: (e.target as HTMLInputElement).value })} />
      </div>

      <h3 style={{ fontSize: 18, margin: "24px 0 12px" }}>Horários</h3>
      {DIAS.map((dia, i) => {
        const h = settings.horarios[String(i)] ?? { aberto: false, inicio: "07:00", fim: "21:00" };
        return (
          <div key={i} class="card" style={{ marginBottom: 8, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, minWidth: 120, cursor: "pointer", minHeight: 48 }}>
              <input
                type="checkbox"
                checked={h.aberto}
                onChange={(e) => setSettings({
                  ...settings,
                  horarios: { ...settings.horarios, [String(i)]: { ...h, aberto: (e.target as HTMLInputElement).checked } },
                })}
                style={{ width: 20, height: 20, accentColor: "var(--color-brand)" }}
              />
              <span style={{ fontWeight: 600 }}>{dia}</span>
            </label>
            {h.aberto && (
              <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input
                  class="field"
                  style={{ width: 84, height: 48, padding: "0 8px", textAlign: "center" }}
                  value={h.inicio}
                  onInput={(e) => setSettings({
                    ...settings,
                    horarios: { ...settings.horarios, [String(i)]: { ...h, inicio: (e.target as HTMLInputElement).value } },
                  })}
                />
                <span style={{ color: "var(--color-text-muted)" }}>às</span>
                <input
                  class="field"
                  style={{ width: 84, height: 48, padding: "0 8px", textAlign: "center" }}
                  value={h.fim}
                  onInput={(e) => setSettings({
                    ...settings,
                    horarios: { ...settings.horarios, [String(i)]: { ...h, fim: (e.target as HTMLInputElement).value } },
                  })}
                />
              </span>
            )}
          </div>
        );
      })}

      <div style={{ display: "flex", gap: 12, marginTop: 16 }}>
        <div style={{ flex: 1 }}>
          <label class="label" htmlFor="cfg-ant">Antecedência mínima (min)</label>
          <input
            id="cfg-ant" class="field" inputMode="numeric" type="number" min={0}
            value={settings.antecedencia_minima_min}
            onInput={(e) => setSettings({ ...settings, antecedencia_minima_min: Number((e.target as HTMLInputElement).value) })}
          />
        </div>
        <div style={{ flex: 1 }}>
          <label class="label" htmlFor="cfg-int">Intervalo entre horários (min)</label>
          <input
            id="cfg-int" class="field" inputMode="numeric" type="number" min={15}
            value={settings.intervalo_min}
            onInput={(e) => setSettings({ ...settings, intervalo_min: Number((e.target as HTMLInputElement).value) })}
          />
        </div>
      </div>

      <h3 style={{ fontSize: 18, margin: "24px 0 12px" }}>Lembretes e retorno</h3>
      <label class="label" htmlFor="cfg-jan">Lembretes antes do horário (minutos, separados por vírgula)</label>
      <input
        id="cfg-jan" class="field" placeholder="1440, 120"
        value={settings.lembrete_janelas.join(", ")}
        onInput={(e) => {
          const nums = (e.target as HTMLInputElement).value.split(",").map((v) => Number(v.trim())).filter((n) => Number.isFinite(n));
          setSettings({ ...settings, lembrete_janelas: nums });
        }}
      />
      <div style={{ marginTop: 12 }}>
        <label class="label" htmlFor="cfg-ret">Dias sem visita para entrar em "Hora de voltar"</label>
        <input
          id="cfg-ret" class="field" inputMode="numeric" type="number" min={1}
          value={settings.retorno_dias}
          onInput={(e) => setSettings({ ...settings, retorno_dias: Number((e.target as HTMLInputElement).value) })}
        />
      </div>

      <h3 style={{ fontSize: 18, margin: "24px 0 12px" }}>Sinal via Pix</h3>
      <p style={{ margin: "0 0 12px", color: "var(--color-text-muted)", fontSize: 14, lineHeight: 1.45 }}>
        O sinal via Pix entra no plano pago, para alongamento e manutenção. No grátis o horário segue sem sinal. Quem confirma o Pix é você, no WhatsApp.
      </p>
      <label class="label" htmlFor="cfg-sinal-tipo">Tipo de sinal</label>
      <select
        id="cfg-sinal-tipo" class="field"
        value={settings.sinal_tipo}
        onChange={(e) => setSettings({ ...settings, sinal_tipo: (e.target as HTMLSelectElement).value })}
      >
        <option value="nenhum">Sem sinal</option>
        <option value="fixo">Valor fixo (R$)</option>
        <option value="percentual">Percentual do total (%)</option>
      </select>
      {settings.sinal_tipo !== "nenhum" && (
        <div style={{ marginTop: 12 }}>
          <label class="label" htmlFor="cfg-sinal-v">Valor do sinal</label>
          <input
            id="cfg-sinal-v" class="field" inputMode="decimal" type="number" min={0} step="0.01"
            value={settings.sinal_valor}
            onInput={(e) => setSettings({ ...settings, sinal_valor: Number((e.target as HTMLInputElement).value) })}
          />
        </div>
      )}

      <h3 style={{ fontSize: 18, margin: "24px 0 12px" }}>Pix da manicure</h3>
      <p style={{ margin: "0 0 12px", color: "var(--color-text-muted)", fontSize: 14, lineHeight: 1.45 }}>
        O sinal cai nesta chave. Sem chave, a agenda não mostra Pix.
      </p>
      <label class="label" htmlFor="cfg-pix-chave">Chave Pix (CPF/CNPJ só números, celular com +55, e-mail ou chave aleatória)</label>
      <input
        id="cfg-pix-chave" class="field" autoComplete="off" maxLength={77}
        value={settings.pix_chave ?? ""}
        onInput={(e) => setSettings({ ...settings, pix_chave: (e.target as HTMLInputElement).value })}
      />
      <label class="label" htmlFor="cfg-pix-nome" style={{ marginTop: 12 }}>Nome de quem recebe</label>
      <input
        id="cfg-pix-nome" class="field" maxLength={25}
        value={settings.pix_nome ?? ""}
        onInput={(e) => setSettings({ ...settings, pix_nome: (e.target as HTMLInputElement).value })}
      />
      <label class="label" htmlFor="cfg-pix-cidade" style={{ marginTop: 12 }}>Cidade</label>
      <input
        id="cfg-pix-cidade" class="field" maxLength={15}
        value={settings.pix_cidade ?? ""}
        onInput={(e) => setSettings({ ...settings, pix_cidade: (e.target as HTMLInputElement).value })}
      />

      <button class="btn-primary" style={{ marginTop: 24 }} disabled={salvando} onClick={salvar}>
        {salvando ? "Salvando..." : "Salvar configurações"}
      </button>

      <PinDoPainel />
    </div>
  );
}

/**
 * Criar ou trocar o PIN do painel. Com PIN já criado, pede o PIN atual ou a
 * senha da conta. Trocar desconecta os outros aparelhos (o token antigo cai).
 */
function PinDoPainel() {
  const [pinNovo, setPinNovo] = useState("");
  const [pinAtual, setPinAtual] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function trocar() {
    setErro("");
    setOk("");
    if (!/^\d{6,8}$/.test(pinNovo)) {
      setErro("O PIN novo precisa ter de 6 a 8 números.");
      return;
    }
    setSalvando(true);
    try {
      const d = await api<{ token: string; tenant: string }>("POST", "/api/owner/pin", {
        pin_novo: pinNovo, pin_atual: pinAtual || undefined, senha: senha || undefined,
      });
      setToken(d.token, d.tenant);
      setPinNovo("");
      setPinAtual("");
      setSenha("");
      setOk("PIN salvo. Os outros aparelhos precisam entrar de novo.");
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div>
      <h3 style={{ fontSize: 18, margin: "32px 0 12px" }}>PIN do painel</h3>
      <p style={{ margin: "0 0 12px", color: "var(--color-text-muted)", fontSize: 14, lineHeight: 1.45 }}>
        De 6 a 8 números. Para trocar um PIN que já existe, informe o PIN atual ou a senha da conta.
      </p>
      <ErrBanner mensagem={erro} />
      <OkBanner mensagem={ok} />
      <label class="label" htmlFor="cfg-pin-atual">PIN atual (se já tiver)</label>
      <input
        id="cfg-pin-atual" class="field" type="password" inputMode="numeric" autoComplete="current-password" maxLength={8}
        value={pinAtual} onInput={(e) => setPinAtual((e.target as HTMLInputElement).value)}
      />
      <label class="label" htmlFor="cfg-pin-senha" style={{ marginTop: 12 }}>Ou a senha da conta</label>
      <input
        id="cfg-pin-senha" class="field" type="password" autoComplete="current-password"
        value={senha} onInput={(e) => setSenha((e.target as HTMLInputElement).value)}
      />
      <label class="label" htmlFor="cfg-pin-novo" style={{ marginTop: 12 }}>PIN novo</label>
      <input
        id="cfg-pin-novo" class="field" type="password" inputMode="numeric" autoComplete="new-password" maxLength={8}
        value={pinNovo} onInput={(e) => setPinNovo((e.target as HTMLInputElement).value)}
      />
      <button class="btn-primary" style={{ marginTop: 16 }} disabled={salvando} onClick={trocar}>
        {salvando ? "Salvando..." : "Salvar PIN"}
      </button>
    </div>
  );
}
