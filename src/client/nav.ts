/** Abas do painel da dona. */
export type Aba =
  | "hoje"
  | "agenda"
  | "clientes"
  | "servicos"
  | "pacotes"
  | "produtos"
  | "caixa"
  | "lembretes"
  | "mensagens"
  | "ajustes"
  | "plano"
  | "mais";

export const NAV_PRINCIPAL: Array<{ id: Aba; label: string }> = [
  { id: "hoje", label: "Hoje" },
  { id: "agenda", label: "Agenda" },
  { id: "clientes", label: "Clientes" },
  { id: "caixa", label: "Caixa" },
  { id: "mais", label: "Mais" },
];

export const NAV_MAIS: Array<{ id: Aba; nome: string; texto: string }> = [
  { id: "plano", nome: "Plano", texto: "Agendamentos do mês e o que está liberado" },
  { id: "hoje", nome: "Hoje", texto: "Resumo e próximos do dia" },
  { id: "agenda", nome: "Agenda", texto: "Horários, unhas e status" },
  { id: "clientes", nome: "Clientes", texto: "Fichas, esmalte e histórico" },
  { id: "servicos", nome: "Serviços", texto: "Manicure, pedicure e preços" },
  { id: "pacotes", nome: "Pacotes", texto: "Sessões e créditos" },
  { id: "produtos", nome: "Produtos", texto: "Esmaltes e estoque" },
  { id: "caixa", nome: "Caixa", texto: "Receita e comissões" },
  { id: "lembretes", nome: "Lembretes", texto: "WhatsApp e retornos" },
  { id: "mensagens", nome: "Mensagens", texto: "Avisos para clientes" },
  { id: "ajustes", nome: "Ajustes", texto: "Horários e a manicure" },
];
