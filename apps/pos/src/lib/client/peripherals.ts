/**
 * E25 · HU-425 · Capa de periféricos agnóstica: la venta pide acciones
 * (`printReceipt`, `openDrawer`, lectura de códigos) y el adaptador configurado
 * por caja decide cómo. Adaptadores incluidos: impresión del navegador, agente
 * local (ESC/POS por HTTP en el propio equipo), lector como teclado y cámara.
 * Agregar un equipo = otro adaptador con el mismo contrato.
 */
import { escposReceipt, ESCPOS_OPEN_DRAWER, isScannerBurst, type PeripheralConfig } from '@merkiai/database/pos'

export interface PrinterAdapter { print(lines: string[], opts?: { openDrawer?: boolean }): Promise<boolean> }
export interface DrawerAdapter { open(): Promise<boolean> }

const agentPost = async (url: string, bytes: Uint8Array) => {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: bytes as unknown as BodyInit })
    return r.ok
  } catch { return false }
}

export const browserPrinter: PrinterAdapter = {
  async print(lines) {
    if (typeof document === 'undefined') return false
    const frame = document.createElement('iframe')
    frame.setAttribute('aria-hidden', 'true')
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0'
    document.body.appendChild(frame)
    const doc = frame.contentDocument
    if (!doc) { frame.remove(); return false }
    const pre = doc.createElement('pre')
    pre.textContent = lines.join('\n')
    pre.style.cssText = 'font:12px/1.3 monospace;margin:0;white-space:pre'
    doc.body.appendChild(pre)
    frame.contentWindow?.focus()
    frame.contentWindow?.print()
    setTimeout(() => frame.remove(), 1000)
    return true
  },
}

export const agentPrinter = (url: string): PrinterAdapter => ({ print: (lines, opts) => agentPost(url, escposReceipt(lines, { openDrawer: opts?.openDrawer })) })
export const agentDrawer = (url: string): DrawerAdapter => ({ open: () => agentPost(url, Uint8Array.from(ESCPOS_OPEN_DRAWER)) })
const none: PrinterAdapter & DrawerAdapter = { print: async () => false, open: async () => false }

/** Adaptadores según la configuración de la caja (Punto de venta → Periféricos). */
export function peripheralsFor(cfg: PeripheralConfig | undefined) {
  const p = cfg?.printer, d = cfg?.drawer
  const printer: PrinterAdapter = p?.adapter === 'agent' && p.agentUrl ? agentPrinter(p.agentUrl) : p?.adapter === 'none' ? none : browserPrinter
  const drawer: DrawerAdapter = d?.adapter === 'agent' && d.agentUrl ? agentDrawer(d.agentUrl) : none
  return { printer, drawer, width: (p?.width ?? 42) as 32 | 42 | 48, scanner: cfg?.scanner?.adapter ?? 'keyboard' }
}

/**
 * Lector como teclado: escucha ráfagas rápidas terminadas en Enter fuera de los
 * campos de texto. Devuelve la función para dejar de escuchar.
 */
export function listenKeyboardScanner(onCode: (code: string) => void): () => void {
  let buf: Array<{ key: string; t: number }> = []
  const handler = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') && !target.dataset.scanner) return
    const t = performance.now()
    if (buf.length && t - buf[buf.length - 1].t > 100) buf = []
    if (e.key.length === 1 || e.key === 'Enter') buf.push({ key: e.key, t })
    if (e.key === 'Enter') {
      const code = isScannerBurst(buf)
      buf = []
      if (code) { e.preventDefault(); onCode(code) }
    }
  }
  window.addEventListener('keydown', handler)
  return () => window.removeEventListener('keydown', handler)
}

/** Lector por cámara (API BarcodeDetector del navegador, si existe). */
export async function scanWithCamera(video: HTMLVideoElement, onCode: (code: string) => void, signal: AbortSignal): Promise<boolean> {
  const BD = (globalThis as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => { detect(v: HTMLVideoElement): Promise<Array<{ rawValue: string }>> } }).BarcodeDetector
  if (!BD || !navigator.mediaDevices?.getUserMedia) return false
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
  video.srcObject = stream
  await video.play()
  const detector = new BD({ formats: ['ean_13', 'ean_8', 'code_128', 'upc_a', 'upc_e', 'qr_code'] })
  const stop = () => stream.getTracks().forEach((tr) => tr.stop())
  signal.addEventListener('abort', stop)
  const loop = async () => {
    if (signal.aborted) return
    const found = await detector.detect(video).catch(() => [])
    if (found[0]?.rawValue) { onCode(found[0].rawValue); stop(); return }
    setTimeout(loop, 250)
  }
  void loop()
  return true
}
