/**
 * Mensagens de WhatsApp — só texto pronto + link wa.me.
 *
 * REGRA PERMANENTE: não há envio automático de WhatsApp. O app nunca
 * envia sozinho: ele monta a mensagem e abre o wa.me no WhatsApp do
 * celular da dona, pelo número da própria manicure, sem custo e sem
 * conta Business. Ver lib/lembretes.ts.
 */
import { digitsOnly, formatISODateBR } from "../../shared/format.ts";

/** Link wa.me com a mensagem já preenchida. */
export function waMeLink(phone: string, message: string): string {
  const digits = digitsOnly(phone);
  const ddi = digits.startsWith("55") ? digits : `55${digits}`;
  return `https://wa.me/${ddi}?text=${encodeURIComponent(message)}`;
}

export interface BookingMessageOpts {
  shopName: string;
  clientName: string;
  serviceName: string;
  profissionalName: string;
  date: string;
  startTime: string;
}

/** Confirmação do agendamento (dona -> cliente). */
export function confirmationMessage(opts: BookingMessageOpts): string {
  const date = formatISODateBR(opts.date);
  return (
    `Oi, ${opts.clientName}! Aqui é da ${opts.shopName}. ` +
    `Seu horário de ${opts.serviceName} com ${opts.profissionalName} está marcado para ${date} às ${opts.startTime}. ` +
    `Qualquer coisa, responde aqui.`
  );
}

/** Lembrete do horário (dona -> cliente). */
export function reminderMessage(opts: BookingMessageOpts): string {
  const date = formatISODateBR(opts.date);
  return (
    `Oi, ${opts.clientName}! Lembrando do seu horário de ${opts.serviceName} com ${opts.profissionalName} ` +
    `em ${date}, às ${opts.startTime}. Te esperamos na ${opts.shopName}.`
  );
}

/** Mensagem de confirmação do agendamento, do ponto de vista da dona. */
export function confirmacaoDonoMessage(opts: BookingMessageOpts): string {
  const date = formatISODateBR(opts.date);
  return (
    `Oi, ${opts.clientName}! Aqui é da ${opts.shopName}. ` +
    `Seu horário de ${opts.serviceName} com ${opts.profissionalName} está marcado para ${date} às ${opts.startTime}. ` +
    `Qualquer coisa, responde aqui.`
  );
}
