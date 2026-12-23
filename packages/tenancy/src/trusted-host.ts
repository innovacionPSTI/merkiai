/**
 * HU-520 · Host CONFIABLE de la petición (anti Host-header / cache-key injection).
 *
 * La caché de borde (Cloudflare) arma su llave con `Host`. Si la app leyera otra
 * cabecera para decidir la tienda o construir URLs (p. ej. `X-Forwarded-Host`, que
 * un cliente puede inventar), una respuesta armada con un host ajeno quedaría
 * guardada bajo la llave de otro comercio. Por eso:
 *   - el host sale SOLO de `Host` (lo fija el navegador/CDN y coincide con la llave);
 *   - `X-Forwarded-Host` / `X-Forwarded-Proto` se ignoran;
 *   - el protocolo es siempre `https`, salvo en desarrollo local.
 *
 * Pura y apta para edge (sin dependencias).
 */

export type HeaderGetter = (name: string) => string | null | undefined

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\]|[a-z0-9-]+\.localhost)$/

/** Normaliza un host: minúsculas, sin puerto, solo [a-z0-9.-], máx. 253. '' si es inválido. */
export function normalizeRequestHost(raw: string | null | undefined): string {
  const h = String(raw ?? '').trim().toLowerCase()
  if (!h || h.length > 260 || /[\s,/\\@?#]/.test(h)) return ''
  const noPort = h.startsWith('[') ? h.replace(/:\d+$/, '') : h.replace(/:\d+$/, '')
  if (noPort === '[::1]') return noPort
  if (!/^[a-z0-9.-]{1,253}$/.test(noPort) || noPort.startsWith('.') || noPort.endsWith('.') || noPort.includes('..')) return ''
  return noPort
}

/** Host confiable de la petición (solo `Host`). */
export function trustedHost(get: HeaderGetter): string {
  return normalizeRequestHost(get('host'))
}

/** ¿Es un host de desarrollo local? */
export function isLocalHost(host: string): boolean {
  return LOCAL.test(host)
}

/** Protocolo confiable: `https` siempre, `http` solo en desarrollo local. */
export function trustedProto(host: string): 'http' | 'https' {
  return isLocalHost(host) ? 'http' : 'https'
}

/** Origen confiable `proto://host` ('' si no hay host válido). Conserva el puerto solo en local. */
export function trustedOrigin(get: HeaderGetter): string {
  const host = trustedHost(get)
  if (!host) return ''
  const raw = String(get('host') ?? '').trim().toLowerCase()
  const port = isLocalHost(host) ? (raw.match(/:(\d{2,5})$/)?.[1] ?? '') : ''
  return `${trustedProto(host)}://${host}${port ? `:${port}` : ''}`
}

/**
 * ¿La petición trae un `X-Forwarded-Host` distinto del `Host`? Señal de intento de
 * envenenamiento (o de un proxy mal configurado): esa respuesta no se cachea.
 */
export function forwardedHostMismatch(get: HeaderGetter): boolean {
  const fwd = get('x-forwarded-host')
  if (!fwd) return false
  const first = normalizeRequestHost(String(fwd).split(',')[0])
  return first !== trustedHost(get)
}
