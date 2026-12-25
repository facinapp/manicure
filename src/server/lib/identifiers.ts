/**
 * Identificadores de agendamento — `AGD-N-XXXXXX` (AGD-12-K7Q2MX).
 *
 * O sufixo tem 6 caracteres aleatórios (crypto.getRandomValues) de um
 * alfabeto de 32 sem letras que confundem (sem I, O, 0 e 1): 30 bits. Com o
 * telefone e o próprio código, ninguém chuta o código da vizinha. As rotas
 * públicas só aceitam este formato; os códigos antigos (`AGD-N`) seguem
 * valendo no painel da dona.
 *
 * O número vem de um contador ÚNICO do D1 (`_meta.booking_counter`),
 * incrementado numa instrução só (UPDATE ... RETURNING), sem corrida entre
 * dois pedidos. Antes era SELECT e depois gravação: dois agendamentos ao
 * mesmo tempo pegavam o mesmo número e um deles falhava com erro 500.
 *
 * Na primeira chamada de cada isolate, o contador é alinhado ao maior número
 * já usado, para nunca repetir um identificador emitido antes.
 */
import { get, run } from "../db.ts";

let alinhado = false;

async function alinharContador(): Promise<void> {
  await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('booking_counter', '0')");
  const maior = await get<{ n: number | null }>(
    "SELECT MAX(CAST(SUBSTR(identifier, INSTR(identifier, '-') + 1) AS INTEGER)) as n FROM agendamentos",
  );
  const n = Number(maior?.n ?? 0);
  if (Number.isFinite(n) && n > 0) {
    await run(
      "UPDATE _meta SET value = CAST(? AS TEXT) WHERE key = 'booking_counter' AND CAST(value AS INTEGER) < ?",
      [n, n],
    );
  }
  alinhado = true;
}

const ALFABETO = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** 6 caracteres aleatórios do alfabeto (32 = 2^5, sem viés). */
export function sufixoAleatorio(tamanho = 6): string {
  const bytes = new Uint8Array(tamanho);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += ALFABETO[b & 31];
  return out;
}

/** Código no formato novo, o único aceito nas rotas públicas. */
export function codigoPublicoValido(codigo: string): boolean {
  return /^[A-Z0-9]{1,12}-\d+-[2-9A-HJ-NP-Z]{6}$/.test(codigo);
}

/** Próximo identificador de agendamento (número único no D1 inteiro + sufixo aleatório). */
export async function nextBookingIdentifier(): Promise<string> {
  if (!alinhado) await alinharContador();
  const row = await get<{ value: string }>(
    "UPDATE _meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = 'booking_counter' RETURNING value",
  );
  const next = parseInt(row?.value ?? "", 10);
  if (!Number.isFinite(next)) throw new Error("Contador de agendamentos indisponível.");
  const prefix = await get<{ value: string }>("SELECT value FROM _meta WHERE key = 'booking_prefix'");
  return `${prefix?.value || "AGD"}-${next}-${sufixoAleatorio()}`;
}
