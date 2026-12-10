/** Menu Mais — todos os módulos com nome próprio. */
import { NAV_MAIS, type Aba } from "../nav";

export function MaisView(props: { onAbrir: (aba: Aba) => void }) {
  return (
    <div>
      <h1 class="screen-title" style={{ margin: "8px 0 4px" }}>Mais</h1>
      <p class="screen-sub" style={{ marginBottom: 20 }}>
        Todos os módulos do painel, cada um na sua tela.
      </p>
      <div class="mais-grid">
        {NAV_MAIS.map((item) => (
          <button key={item.id} class="mais-item" onClick={() => props.onAbrir(item.id)}>
            <strong>{item.nome}</strong>
            <span>{item.texto}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
