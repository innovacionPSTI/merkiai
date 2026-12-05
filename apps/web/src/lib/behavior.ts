/**
 * HU-136 · Captura de eventos de comportamiento en el navegador.
 * Solo envía si el visitante aceptó cookies de ANALÍTICA (el servidor lo vuelve
 * a comprobar). Agrupa los eventos y los manda en lote (sendBeacon) para no
 * afectar la navegación. Nunca lanza.
 */
import { CONSENT_COOKIE, parseConsent, allows } from './consent'

export type BehaviorEvent =
  | { type: 'view'; productId: number; categoryId?: number | null; ref?: 'rec:personal' | 'rec:popular' }
  | { type: 'search'; query: string }
  | { type: 'add_to_cart'; productId: number; quantity?: number }

const queue: BehaviorEvent[] = []
let timer: ReturnType<typeof setTimeout> | null = null
const FLUSH_MS = 2_000

export function analyticsAllowed(cookie: string = typeof document !== 'undefined' ? document.cookie : ''): boolean {
  const raw = cookie.split('; ').find((c) => c.startsWith(`${CONSENT_COOKIE}=`))?.slice(CONSENT_COOKIE.length + 1)
  return allows(parseConsent(raw ?? null), 'analytics')
}

function send(body: unknown): void {
  const json = JSON.stringify(body)
  try {
    if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
      navigator.sendBeacon('/api/behavior', new Blob([json], { type: 'application/json' }))
      return
    }
  } catch { /* cae a fetch */ }
  void fetch('/api/behavior', { method: 'POST', headers: { 'content-type': 'application/json' }, body: json, keepalive: true }).catch(() => undefined)
}

export function flushBehavior(): void {
  if (timer) { clearTimeout(timer); timer = null }
  if (!queue.length) return
  send({ events: queue.splice(0, 10) })
  if (queue.length) flushBehavior()
}

export function trackBehavior(e: BehaviorEvent): void {
  if (typeof window === 'undefined' || !analyticsAllowed()) return
  queue.push(e)
  if (queue.length >= 10) return flushBehavior()
  if (!timer) timer = setTimeout(flushBehavior, FLUSH_MS)
}

/** Compra: el servidor la confirma con el pedido aprobado. Una vez por pedido. */
export function trackPurchaseBehavior(orderNumber: string): void {
  if (typeof window === 'undefined' || !analyticsAllowed()) return
  try {
    const key = `mk_bh_purchase_${orderNumber}`
    if (sessionStorage.getItem(key)) return
    sessionStorage.setItem(key, '1')
  } catch { /* sin almacenamiento: el servidor deduplica */ }
  send({ purchase: orderNumber })
}

/** Al iniciar sesión: une los eventos anónimos de esta sesión a la cuenta. */
export function mergeBehaviorSession(): void {
  if (typeof window === 'undefined' || !analyticsAllowed()) return
  void fetch('/api/behavior/merge', { method: 'POST' }).catch(() => undefined)
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushBehavior)
}

/** Solo pruebas. */
export function __behaviorQueue() { return queue }
