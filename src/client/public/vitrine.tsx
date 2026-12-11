/** Página pública de uma manicure — /p/<slug>. Um link por empresa. */
import { useEffect, useState } from "preact/hooks";
import { api, type Servico, type Profissional } from "../api";

function formatBRL(value: number): string {
  return (value ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function Vitrine() {
  const slug = window.location.pathname.split("/p/")[1]?.split("/")[0] ?? "";
  const [nome, setNome] = useState("");
  const [servicos, setServicos] = useState<Servico[]>([]);
  const [profissionais, setProfissionais] = useState<Profissional[]>([]);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [marca, setMarca] = useState(true);
  const [linhaMarca, setLinhaMarca] = useState("Horário marcado com o facin");

  async function carregar() {
    setErro("");
    setCarregando(true);
    const qs = `?tenant=${encodeURIComponent(slug)}`;
    try {
      const loja = await api<{ nome: string; marca_facin?: boolean; marca_linha?: string }>("GET", `/api/public/loja${qs}`);
      setNome(loja.nome || slug);
      setMarca(loja.marca_facin !== false);
      setLinhaMarca(loja.marca_linha ?? "");
      const s = await api<{ servicos: Servico[] }>("GET", `/api/public/servicos${qs}`);
      setServicos(s.servicos);
      const p = await api<{ profissionais: Profissional[] }>("GET", `/api/public/profissionais${qs}`);
      setProfissionais(p.profissionais);
    } catch (e) {
      setErro((e as Error).message || "Não foi possível carregar esta manicure.");
      if (!nome) setNome(slug);
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => { carregar(); }, [slug]);

  if (carregando && servicos.length === 0 && !erro) {
    return <p style={{ maxWidth: 480, margin: "0 auto", padding: 20, color: "#57534C" }}>Carregando...</p>;
  }

  if (erro && servicos.length === 0) {
    return (
      <div style={{ maxWidth: 480, margin: "0 auto", padding: 20 }}>
        <p style={{ color: "#8B1D1D", background: "#FBE6E4", border: "1px solid #C8524B", borderRadius: 12, padding: 12 }}>
          {erro}
        </p>
        <button class="btn-primary" style={{ marginTop: 16 }} onClick={carregar}>
          Tentar de novo
        </button>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px" }}>
      <header style={{ padding: "24px 0 8px" }}>
        {marca && (
          <p style={{ margin: 0, fontWeight: 700, fontSize: 28, color: "#12663D", letterSpacing: "-0.02em" }}>facin</p>
        )}
        <h1 style={{ margin: "12px 0 8px", fontSize: 32, lineHeight: 1.15, letterSpacing: "-0.02em" }}>
          {nome || "Manicure"}
        </h1>
        <p style={{ margin: 0, color: "#4A4640", fontSize: 17 }}>
          Escolha o serviço, a profissional e o horário. Sem aplicativo, sem cadastro.
        </p>
      </header>

      <a href={`/agendar?tenant=${encodeURIComponent(slug)}`} class="btn-primary" style={{ textDecoration: "none", margin: "20px 0" }}>
        Agendar horário
      </a>

      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}

      <h2 style={{ fontSize: 20, margin: "28px 0 12px" }}>Serviços</h2>
      {servicos.length === 0 && <p style={{ color: "#57534C" }}>Nenhum serviço cadastrado ainda.</p>}
      {servicos.map((servico) => (
        <div key={servico.id} class="card" style={{ marginBottom: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
            <div>
              <p style={{ margin: 0, fontWeight: 600, fontSize: 17 }}>{servico.name}</p>
              <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{servico.description}</p>
              <p style={{ margin: "8px 0 0", color: "#57534C", fontSize: 14 }}>
                {servico.duration} min · {formatBRL(servico.price)}
              </p>
            </div>
            <p class="font-mono" style={{ margin: 0, fontWeight: 700, whiteSpace: "nowrap" }}>
              {formatBRL(servico.price)}
            </p>
          </div>
        </div>
      ))}

      <h2 style={{ fontSize: 20, margin: "28px 0 12px" }}>Profissionais</h2>
      {profissionais.map((prof) => (
        <div key={prof.id} class="card" style={{ marginBottom: 12 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{prof.name}</p>
          <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{prof.title}</p>
        </div>
      ))}

      <footer style={{ marginTop: 32, paddingTop: 16, borderTop: "1px solid #D4CEC2", color: "#57534C", fontSize: 14, textAlign: "center" }}>
        {marca && linhaMarca && <p class="marca-linha" style={{ marginTop: 0, borderTop: "none", paddingTop: 0 }}>{linhaMarca}</p>}
        <p style={{ margin: "8px 0 0" }}>
          <a href="/privacidade" style={{ color: "#12663D" }}>Política de Privacidade</a>
        </p>
      </footer>
    </div>
  );
}
