/**
 * Único ponto de teto, prazo e preços do plano da manicure.
 *
 * Trocar um número aqui muda o painel, a trava e o texto. Preço é
 * proposta: nada aqui cobra a manicure.
 */
export const PLG = {
  metrica: "agendamentos",
  tetoGratis: 30,
  carenciaHoras: 72,
  fuso: "America/Sao_Paulo",
  marcaLinha: "Horário marcado com o facin",
  usuariosInclusos: 1,
  unidadesInclusas: 1,
  propostaCentavos: {
    planoMensal: 1990,
    planoAnualPorMes: 1590,
    usuarioExtra: 990,
    unidadeExtra: 1490,
  },
} as const;

export function formatarReais(centavos: number): string {
  return (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
