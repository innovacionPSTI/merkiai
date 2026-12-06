/**
 * E25 · Cifrado en la caja (WebCrypto), HU-429 / ADR-015 §2.13a.
 *
 * - Secreto del equipo: clave AES-GCM NO exportable generada en el navegador y
 *   guardada en IndexedDB. Copiar los datos a otro equipo no permite leerlos.
 * - Clave de datos de la caja (la entrega el servidor al emparejar): se guarda
 *   cifrada con el secreto del equipo y solo se descifra mientras hay una sesión
 *   de cajero abierta (se descarta de memoria al bloquear).
 * - Registros de clientes cifrados (AES-GCM) + índice ciego (HMAC) para buscar
 *   por documento o teléfono exactos sin descifrar todo.
 * - PIN: PBKDF2-SHA256 igual al del servidor, comparación en tiempo constante.
 */
import type { KV } from './kv'

const subtle = () => globalThis.crypto.subtle
const enc = new TextEncoder()
const dec = new TextDecoder()

export const b64 = {
  from: (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
  to: (u: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(u))),
}

export interface Sealed { iv: string; ct: string }

export async function deviceKey(store: KV): Promise<CryptoKey> {
  const existing = await store.get<CryptoKey>('deviceKey')
  if (existing) return existing
  const k = await subtle().generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  await store.set('deviceKey', k)
  return k
}

export async function sealBytes(key: CryptoKey, bytes: Uint8Array<ArrayBuffer>): Promise<Sealed> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, key, bytes)
  return { iv: b64.to(iv), ct: b64.to(ct) }
}

export async function openBytes(key: CryptoKey, s: Sealed): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: b64.from(s.iv) }, key, b64.from(s.ct)))
}

export const sealJson = (key: CryptoKey, v: unknown) => sealBytes(key, enc.encode(JSON.stringify(v)))
export async function openJson<T>(key: CryptoKey, s: Sealed): Promise<T> { return JSON.parse(dec.decode(await openBytes(key, s))) as T }

/** Guarda la clave de datos cifrada con el secreto del equipo. */
export async function storeDataKey(store: KV, dataKeyB64: string): Promise<void> {
  await store.set('dek', await sealBytes(await deviceKey(store), b64.from(dataKeyB64)))
}

export interface DataKeys { aes: CryptoKey; index: CryptoKey }

/** Abre la clave de datos para la sesión del cajero (nunca exportable). */
export async function unlockDataKey(store: KV): Promise<DataKeys | null> {
  const sealed = await store.get<Sealed>('dek')
  if (!sealed) return null
  const raw = await openBytes(await deviceKey(store), sealed)
  const aes = await subtle().importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
  const idxRaw = await subtle().digest('SHA-256', new Uint8Array([...enc.encode('merkiai-pos-index:'), ...raw]))
  const index = await subtle().importKey('raw', idxRaw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  raw.fill(0)
  return { aes, index }
}

/** Índice ciego de un valor exacto (documento o teléfono normalizado). */
export async function blindIndex(key: CryptoKey, value: string): Promise<string> {
  const norm = value.replace(/[^\dA-Za-z]/g, '').toUpperCase()
  const sig = await subtle().sign('HMAC', key, enc.encode(norm))
  return b64.to(sig).slice(0, 22)
}

/** Verifica un PIN contra su derivación (PBKDF2-SHA256, 32 bytes). */
export async function verifyPin(pin: string, saltB64: string, hashB64: string, iterations: number): Promise<boolean> {
  const base = await subtle().importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits'])
  const bits = new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: b64.from(saltB64), iterations }, base, 256))
  const want = b64.from(hashB64)
  if (want.length !== bits.length) return false
  let diff = 0
  for (let i = 0; i < bits.length; i++) diff |= bits[i] ^ want[i]
  return diff === 0
}

export const uuid = () => globalThis.crypto.randomUUID()
