/**
 * E14 · HU-199 · Id de correlación por solicitud (`x-request-id`). Lo fija el
 * middleware de cada app: respeta el que trae la solicitud si es seguro (lo
 * pone el balanceador, otro servicio o la caja) y si no genera uno. Viaja en la
 * respuesta, en los logs (`safeLog`), en los errores reportados y en los
 * eventos de dominio. Compatible con el edge (solo Web Crypto).
 */
export const REQUEST_ID_HEADER = 'x-request-id'
const SAFE = /^[A-Za-z0-9._:-]{8,128}$/

/** Id recibido si es seguro; si no, uno nuevo (UUID). PURA salvo el aleatorio. */
export function resolveRequestId(incoming: string | null | undefined, gen: () => string = () => crypto.randomUUID()): string {
  const v = (incoming ?? '').trim()
  return SAFE.test(v) ? v : gen()
}
