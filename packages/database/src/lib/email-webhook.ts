/**
 * HU-161 · Verificación de los webhooks de eventos de correo.
 *
 * Resend firma con Svix: `svix-id`, `svix-timestamp` y `svix-signature`
 * («v1,<base64>» separados por espacio). Contenido firmado: `${id}.${timestamp}.${cuerpo}`,
 * llave = base64 del secreto sin el prefijo `whsec_`, HMAC-SHA256. Se rechaza un
 * timestamp a más de 5 min (anti-replay).
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

export function verifySvixSignature(o: { secret: string; id: string | null; timestamp: string | null; signature: string | null; body: string; now?: number; toleranceSec?: number }): boolean {
  if (!o.secret || !o.id || !o.timestamp || !o.signature) return false
  const ts = Number(o.timestamp)
  const now = Math.floor((o.now ?? Date.now()) / 1000)
  if (!Number.isFinite(ts) || Math.abs(now - ts) > (o.toleranceSec ?? 300)) return false
  let key: Buffer
  try { key = Buffer.from(o.secret.replace(/^whsec_/, ''), 'base64') } catch { return false }
  if (!key.length) return false
  const expected = createHmac('sha256', key).update(`${o.id}.${o.timestamp}.${o.body}`).digest()
  return o.signature.split(' ').some((part) => {
    const [version, sig] = part.split(',')
    if (version !== 'v1' || !sig) return false
    const got = Buffer.from(sig, 'base64')
    return got.length === expected.length && timingSafeEqual(got, expected)
  })
}
