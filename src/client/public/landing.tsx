/** Landing da manicure — identidade do negócio com imagem, horários e endereço. */
import { useEffect, useState } from "preact/hooks";
import { api, type Servico, type Profissional } from "../api";
import { formatBRL } from "../lib/format";
import { EmptyState, ErrorState, LoadingSkeleton } from "../components/ui/states";

const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

type Horario = { aberto: boolean; inicio: string; fim: string };

type Loja = {
  nome: string;
  whatsapp: string;
  endereco: string;
  horarios: Record<string, Horario>;
};

const HERO_IMG =
  "https://images.unsplash.com/photo-1604654894610-df63bc536371?auto=format&fit=crop&w=1200&q=80";

export function Landing() {
  const [loja, setLoja] = useState<Loja | null>(null);
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [profissionais, setProfissionais] = useState<Profissional[]>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);

  async function carregar() {
    setErro("");
    setCarregando(true);
    try {
      const dados = await api<Loja>("GET", "/api/public/loja");
      setLoja(dados);
      const svc = await api<{ servicos: Servico[] }>("GET", "/api/public/servicos");
      setServicos(svc.servicos);
      const prof = await api<{ profissionais: Profissional[] }>("GET", "/api/public/profissionais");
      setProfissionais(prof.profissionais);
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar a página.");
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, []);

  if (carregando && !loja) {
    return (
      <div class="panel-shell" style={{ paddingBottom: 40 }}>
        <LoadingSkeleton titulo="Abrindo a manicure..." linhas={4} />
      </div>
    );
  }

  if (!loja && erro) {
    return (
      <div class="panel-shell" style={{ paddingBottom: 40 }}>
        <ErrorState mensagem={erro} onRetry={carregar} />
      </div>
    );
  }

  const nome = loja?.nome || "Manicure";
  const horariosAbertos = Object.entries(loja?.horarios ?? {})
    .filter(([, h]) => h.aberto)
    .map(([dia, h]) => `${DIAS[Number(dia)] ?? dia}: ${h.inicio} às ${h.fim}`);

  return (
    <div class="panel-shell" style={{ paddingTop: 0, paddingBottom: 40 }}>
      <section
        class="hero-public"
        style={{ backgroundImage: `url(${HERO_IMG})` }}
        aria-label={`Ambiente e unhas de ${nome}`}
      >
        <div class="hero-public-inner">
          <p style={{ margin: 0, fontWeight: 700, fontSize: 13, letterSpacing: "0.08em", textTransform: "uppercase", opacity: 0.9 }}>
            facin
          </p>
          <h1 style={{ margin: "10px 0 8px", fontSize: 36, lineHeight: 1.1, letterSpacing: "-0.03em" }}>{nome}</h1>
          <p style={{ margin: 0, fontSize: 16, opacity: 0.92, maxWidth: 340 }}>
            Manicure e pedicure com horário marcado. Escolha o serviço e a profissional.
          </p>
        </div>
      </section>

      <a href="/agendar" class="btn-primary" style={{ textDecoration: "none", marginBottom: 20 }}>
        Agendar horário
      </a>

      {(loja?.endereco || horariosAbertos.length > 0 || loja?.whatsapp) && (
        <div class="card" style={{ marginBottom: 24 }}>
          {loja?.endereco && (
            <p style={{ margin: 0, fontSize: 15, color: "var(--color-text-secondary)" }}>
              <strong style={{ color: "var(--color-text-primary)" }}>Endereço</strong><br />
              {loja.endereco}
            </p>
          )}
          {horariosAbertos.length > 0 && (
            <div style={{ marginTop: loja?.endereco ? 14 : 0 }}>
              <p style={{ margin: 0, fontWeight: 700 }}>Horários</p>
              {horariosAbertos.map((linha) => (
                <p key={linha} style={{ margin: "4px 0 0", color: "var(--color-text-secondary)", fontSize: 14 }}>{linha}</p>
              ))}
            </div>
          )}
          {loja?.whatsapp && (
            <p style={{ margin: "14px 0 0", color: "var(--color-text-secondary)", fontSize: 15 }}>
              <strong style={{ color: "var(--color-text-primary)" }}>WhatsApp</strong> · {loja.whatsapp}
            </p>
          )}
        </div>
      )}

      <h2 style={{ fontSize: 20, margin: "8px 0 12px" }}>Serviços</h2>
      {servicos.length === 0 && (
        <EmptyState
          titulo="Serviços em breve"
          texto="A manicure ainda está montando a lista de manicure e pedicure."
        />
      )}
      {servicos.map((s) => (
        <div key={s.id} class="card" style={{ marginBottom: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
            <div style={{ minWidth: 0 }}>
              <p style={{ margin: 0, fontWeight: 600, fontSize: 17 }}>{s.name}</p>
              {s.description && (
                <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>{s.description}</p>
              )}
              <p style={{ margin: "8px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>
                {s.duration} min · {formatBRL(s.price)}
              </p>
            </div>
            <p class="font-mono" style={{ margin: 0, fontWeight: 700, whiteSpace: "nowrap" }}>
              {formatBRL(s.price)}
            </p>
          </div>
        </div>
      ))}

      {profissionais.length > 0 && (
        <>
          <h2 style={{ fontSize: 20, margin: "28px 0 12px" }}>Quem atende</h2>
          {profissionais.map((p) => (
            <div key={p.id} class="card" style={{ marginBottom: 12 }}>
              <p style={{ margin: 0, fontWeight: 600 }}>{p.name}</p>
              {p.title && <p style={{ margin: "4px 0 0", color: "var(--color-text-muted)", fontSize: 14 }}>{p.title}</p>}
            </div>
          ))}
        </>
      )}

      <div class="card" style={{ marginTop: 28, background: "var(--color-tint)", border: "none" }}>
        <p style={{ margin: 0, fontWeight: 600 }}>Horário marcado, sem fila.</p>
        <p style={{ margin: "6px 0 0", color: "var(--color-text-secondary)", fontSize: 15 }}>
          Escolha o serviço, a profissional e o horário. Sem aplicativo, sem cadastro.
        </p>
      </div>

      <footer style={{ marginTop: 32, paddingTop: 16, borderTop: "1px solid var(--color-border-hairline)", color: "var(--color-text-muted)", fontSize: 14 }}>
        <p style={{ margin: 0 }}>Agendamento de manicure e pedicure para {nome}.</p>
        <p style={{ margin: "8px 0 0" }}>
          <a href="/privacidade" style={{ color: "var(--color-brand)" }}>Política de Privacidade</a>
          {" · "}
          <a href="/painel" style={{ color: "var(--color-brand)" }}>Painel da dona</a>
        </p>
      </footer>
    </div>
  );
}
