/**
 * HU-184 · Cifrado en reposo de credenciales de integraciones (pasarelas,
 * transportadoras, correo) — PCI DSS req. 3.
 *
 * AES-256-GCM a nivel de aplicación sobre `integration_instances.credentials`
 * (además de la RLS por tenant). Formato guardado (jsonb):
 *   { "__enc": "v1", "kid": "<id de llave>", "iv": b64, "tag": b64, "data": b64 }
 *
 * Llaves: `CREDENTIALS_ENCRYPTION_KEYS="kid1:<base64 32 bytes>,kid0:<…>"`.
 * La PRIMERA es la activa (cifra); todas descifran → rotación sin downtime:
 *   1. agregar la llave nueva al inicio (la anterior queda detrás),
 *   2. `node scripts/reseal-credentials.mjs` re-cifra todo con la nueva,
 *   3. quitar la anterior.
 *
 * Sin llaves configuradas (desarrollo) se guarda en claro como antes. Con
 * `CREDENTIALS_ENCRYPTION_REQUIRED=true` (producción) guardar sin llave FALLA.
 * Leer un valor cifrado con una llave ausente FALLA (fail-closed: nunca se
 * devuelve basura ni se cae a "sin credenciales" silenciosamente).
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export interface SealedCredentials {
  __enc: 'v1'
  kid: string
  iv: string
  tag: string
  data: string
}

type Keyring = { primary: { kid: string; key: Buffer } | null; byKid: Map<string, Buffer> }

/** Parsea el llavero desde un string `kid:base64,…`. Lanza si una llave no mide 32 bytes. */
export function parseKeyring(raw: string | undefined | null): Keyring {
  const byKid = new Map<string, Buffer>()
  let primary: Keyring['primary'] = null
  for (const part of (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const i = part.indexOf(':')
    const kid = i > 0 ? part.slice(0, i).trim() : ''
    const key = Buffer.from(i > 0 ? part.slice(i + 1).trim() : '', 'base64')
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(kid)) throw new Error('[secret-box] kid inválido en CREDENTIALS_ENCRYPTION_KEYS')
    if (key.length !== 32) throw new Error(`[secret-box] la llave "${kid}" debe medir 32 bytes (base64)`)
    byKid.set(kid, key)
    if (!primary) primary = { kid, key }
  }
  return { primary, byKid }
}

function envKeyring(): Keyring {
  return parseKeyring(process.env.CREDENTIALS_ENCRYPTION_KEYS)
}

export function isSealed(v: unknown): v is SealedCredentials {
  return !!v && typeof v === 'object' && (v as { __enc?: unknown }).__enc === 'v1'
}

/** Cifra un objeto de credenciales con la llave activa (o lo deja en claro si no hay llaves y no es obligatorio). */
export function sealCredentials(creds: Record<string, unknown>, keyring: Keyring = envKeyring()): Record<string, unknown> | SealedCredentials {
  if (!keyring.primary) {
    if (process.env.CREDENTIALS_ENCRYPTION_REQUIRED === 'true') {
      throw new Error('[secret-box] CREDENTIALS_ENCRYPTION_KEYS requerido: no se guardan credenciales en claro (fail-closed)')
    }
    return creds
  }
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', keyring.primary.key, iv)
  const data = Buffer.concat([cipher.update(JSON.stringify(creds ?? {}), 'utf8'), cipher.final()])
  return { __enc: 'v1', kid: keyring.primary.kid, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') }
}

/** Descifra (o devuelve tal cual si estaba en claro — datos previos a HU-184). */
export function openCredentials(value: unknown, keyring: Keyring = envKeyring()): Record<string, unknown> {
  if (!isSealed(value)) return (value as Record<string, unknown>) ?? {}
  const key = keyring.byKid.get(value.kid)
  if (!key) throw new Error(`[secret-box] llave "${value.kid}" no disponible para descifrar credenciales (fail-closed)`)
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(value.iv, 'base64'))
  decipher.setAuthTag(Buffer.from(value.tag, 'base64'))
  const out = Buffer.concat([decipher.update(Buffer.from(value.data, 'base64')), decipher.final()])
  return JSON.parse(out.toString('utf8')) as Record<string, unknown>
}

/** Re-cifra con la llave activa (rotación). Devuelve `null` si ya está con la activa. */
export function resealCredentials(value: unknown, keyring: Keyring = envKeyring()): Record<string, unknown> | SealedCredentials | null {
  if (!keyring.primary) return null
  if (isSealed(value) && value.kid === keyring.primary.kid) return null
  return sealCredentials(openCredentials(value, keyring), keyring)
}
