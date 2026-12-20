/**
 * E25 · HU-425 · Capa de periféricos agnóstica: la venta pide acciones
 * (`printReceipt`, `openDrawer`, lectura de códigos) y el adaptador configurado
 * por caja decide cómo. Adaptadores incluidos: impresión del navegador, agente
 * local (ESC/POS por HTTP en el propio equipo), lector como teclado y cámara.
 * Agregar un equipo = otro adaptador con el mismo contrato.
 */
import { escposReceipt, ESCPOS_OPEN_DRAWER, isScannerBurst, parseTerminalResponse, type PeripheralConfig, type TerminalChargeRequest, type TerminalChargeResult } from '@merkiai/database/pos'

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
  const scale: ScaleAdapter = cfg?.scale?.adapter === 'serial' ? serialScale(cfg.scale.baudRate ?? 9600, cfg.scale.command) : noScale
  const terminal: TerminalAdapter = cfg?.terminal?.adapter === 'agent' && cfg.terminal.agentUrl ? agentTerminal(cfg.terminal.agentUrl) : noTerminal
  return { printer, drawer, scale, terminal, width: (p?.width ?? 42) as 32 | 42 | 48, scanner: cfg?.scanner?.adapter ?? 'keyboard' }
}

// ── HU-510 · báscula ─────────────────────────────────────────────────────────

/** Lee el texto que envía la báscula (el peso lo interpreta `parseScaleReading`). */
export interface ScaleAdapter { available: boolean; read(): Promise<string | null> }
const noScale: ScaleAdapter = { available: false, read: async () => null }

interface SerialPortLike {
  open(o: { baudRate: number }): Promise<void>; close(): Promise<void>
  readable: ReadableStream<Uint8Array> | null; writable: WritableStream<Uint8Array> | null
}

/**
 * Báscula por puerto serie con Web Serial (Chrome/Edge). La primera vez el
 * navegador pide elegir el puerto; luego lo recuerda. Envía el comando (si hay)
 * y lee hasta el fin de línea o 1,5 s.
 */
export function serialScale(baudRate: number, command?: string): ScaleAdapter {
  const serial = typeof navigator !== 'undefined' ? (navigator as unknown as { serial?: { getPorts(): Promise<SerialPortLike[]>; requestPort(): Promise<SerialPortLike> } }).serial : undefined
  if (!serial) return noScale
  return {
    available: true,
    async read() {
      let port: SerialPortLike | undefined
      try {
        port = (await serial.getPorts())[0] ?? (await serial.requestPort())
        await port.open({ baudRate })
        if (command && port.writable) {
          const w = port.writable.getWriter()
          await w.write(new TextEncoder().encode(`${command}\r\n`))
          w.releaseLock()
        }
        const reader = port.readable?.getReader()
        if (!reader) return null
        let text = ''
        const deadline = Date.now() + 1500
        const timer = setTimeout(() => { void reader.cancel().catch(() => undefined) }, 1500)
        try {
          while (Date.now() < deadline) {
            const { value, done } = await reader.read()
            if (done) break
            text += new TextDecoder().decode(value)
            if (/\d/.test(text) && /[\r\n]/.test(text)) break
          }
        } finally { clearTimeout(timer); reader.releaseLock() }
        return text.trim() || null
      } catch { return null } finally { await port?.close().catch(() => undefined) }
    },
  }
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

// ── HU-506 · datáfono integrado por el agente local ─────────────────────────

/**
 * El agente local habla con el datáfono de cualquier marca (SDK del fabricante)
 * y responde con el protocolo de docs/POS-AGENTE-LOCAL.md. La caja nunca ve los
 * datos de la tarjeta: solo autorización, marca y últimos 4 dígitos.
 */
export interface TerminalAdapter {
  available: boolean
  charge(req: TerminalChargeRequest, opts?: { signal?: AbortSignal; onPending?: () => void }): Promise<TerminalChargeResult>
  cancel(reference: string): Promise<void>
}
const noTerminal: TerminalAdapter = { available: false, charge: async () => ({ status: 'error', message: 'Sin datáfono integrado.' }), cancel: async () => undefined }

const TERMINAL_TIMEOUT_MS = 120_000
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((res, rej) => { const t = setTimeout(res, ms); signal?.addEventListener('abort', () => { clearTimeout(t); rej(new Error('aborted')) }, { once: true }) })

export function agentTerminal(url: string): TerminalAdapter {
  const post = async (body: Record<string, unknown>, signal?: AbortSignal): Promise<TerminalChargeResult> => {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
      return parseTerminalResponse(await r.json().catch(() => null))
    } catch (e) { return { status: 'error', message: (e as Error).name === 'AbortError' ? 'Cobro cancelado.' : 'No se pudo conectar con el agente del datáfono.' } }
  }
  return {
    available: true,
    async charge(req, opts) {
      let res = await post({ action: 'charge', ...req }, opts?.signal)
      const deadline = Date.now() + TERMINAL_TIMEOUT_MS
      while (res.status === 'pending' && Date.now() < deadline) {
        opts?.onPending?.()
        try { await sleep(2000, opts?.signal) } catch { return { status: 'error', message: 'Cobro cancelado.' } }
        res = await post({ action: 'status', reference: req.reference }, opts?.signal)
      }
      return res.status === 'pending' ? { status: 'error', message: 'El datáfono no respondió a tiempo.' } : res
    },
    async cancel(reference) { await post({ action: 'cancel', reference }) },
  }
}
