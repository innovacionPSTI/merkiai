/**
 * HU-513 · canal local entre la caja y la pantalla del cliente (misma app, mismo
 * equipo). Usa BroadcastChannel: no pasa por la red ni guarda nada, así que
 * funciona sin conexión. La pantalla pide el estado al abrirse (`hello`).
 */
import type { CustomerDisplayState } from '@merkiai/database/pos'

const CHANNEL = 'merkiai-pos-display'
type Msg = { type: 'state'; state: CustomerDisplayState } | { type: 'hello' }

let channel: BroadcastChannel | null = null
let last: CustomerDisplayState | null = null
let thanksAt = 0
const THANKS_HOLD_MS = 10_000

function open(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null
  if (!channel) {
    channel = new BroadcastChannel(CHANNEL)
    // La caja responde a una pantalla recién abierta con el último estado.
    channel.addEventListener('message', (e: MessageEvent<Msg>) => { if (e.data?.type === 'hello' && last) channel?.postMessage({ type: 'state', state: last } satisfies Msg) })
  }
  return channel
}

/** Lado caja: publica el estado actual (no hace nada si el navegador no tiene el canal). */
let beforeQr: CustomerDisplayState | null = null

/** HU-505 · muestra el QR de pago en la pantalla del cliente (recuerda lo que había). */
export function showQrOnDisplay(state: Extract<CustomerDisplayState, { phase: 'qr' }>): void {
  if (last?.phase !== 'qr') beforeQr = last
  publishDisplay(state)
}

/** HU-505 · al cerrar el cobro por QR vuelve a lo que mostraba antes. */
export function restoreDisplay(): void {
  if (last?.phase === 'qr' && beforeQr) publishDisplay(beforeQr)
  beforeQr = null
}

export function publishDisplay(state: CustomerDisplayState): void {
  // Al terminar la venta el carrito se vacía: no tapar el «gracias» con la espera (la pantalla vuelve sola).
  if (state.phase === 'idle' && last?.phase === 'thanks' && Date.now() - thanksAt < THANKS_HOLD_MS) return
  if (state.phase === 'thanks') thanksAt = Date.now()
  last = state
  open()?.postMessage({ type: 'state', state } satisfies Msg)
}

/** Lado pantalla: escucha los estados y pide el actual. Devuelve la función para dejar de escuchar. */
export function subscribeDisplay(onState: (s: CustomerDisplayState) => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => undefined
  const ch = new BroadcastChannel(CHANNEL)
  const handler = (e: MessageEvent<Msg>) => { if (e.data?.type === 'state') onState(e.data.state) }
  ch.addEventListener('message', handler)
  ch.postMessage({ type: 'hello' } satisfies Msg)
  return () => { ch.removeEventListener('message', handler); ch.close() }
}

/** Abre la pantalla del cliente en una ventana aparte (para moverla al segundo monitor). */
export function openCustomerDisplay(): boolean {
  const w = window.open('/display', 'merkiai-customer-display', 'popup,width=1024,height=640')
  return !!w
}
