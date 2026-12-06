/**
 * E25 · PWA de la caja: registro del service worker, actualización controlada
 * (solo sin caja abierta), almacenamiento persistente e instalación.
 */
import { useSyncExternalStore } from 'react'

interface InstallPromptEvent extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

export interface PwaState {
  /** Hay una versión nueva descargada esperando a activarse. */
  updateReady: boolean
  /** El navegador garantiza no borrar los datos de la caja (null = no se sabe). */
  persisted: boolean | null
  /** Espacio usado / disponible (bytes). */
  usage: number | null
  quota: number | null
  /** Se puede ofrecer «Instalar app» (Chrome/Edge). */
  canInstall: boolean
  /** Ya corre como app instalada. */
  standalone: boolean
  /** iPhone/iPad: se instala desde Compartir → Agregar a inicio. */
  ios: boolean
}

let state: PwaState = { updateReady: false, persisted: null, usage: null, quota: null, canInstall: false, standalone: false, ios: false }
const listeners = new Set<() => void>()
const set = (patch: Partial<PwaState>) => { state = { ...state, ...patch }; listeners.forEach((l) => l()) }
let registration: ServiceWorkerRegistration | null = null
let installEvent: InstallPromptEvent | null = null
let started = false

export function usePwa(): PwaState {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb) } }, () => state, () => state)
}

/** Pide que el navegador no borre IndexedDB (la cola de ventas vive ahí). */
export async function requestPersistence(): Promise<boolean | null> {
  const st = typeof navigator !== 'undefined' ? navigator.storage : undefined
  if (!st?.persist) { set({ persisted: null }); return null }
  let persisted = (await st.persisted?.().catch(() => false)) ?? false
  if (!persisted) persisted = await st.persist().catch(() => false)
  const est = await st.estimate?.().catch(() => null)
  set({ persisted, usage: est?.usage ?? null, quota: est?.quota ?? null })
  return persisted
}

/** Registra el service worker y prepara instalación y actualizaciones. Idempotente. */
export function startPwa(version: string): void {
  if (started || typeof window === 'undefined') return
  started = true
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true
  set({ standalone, ios: /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) })
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e as InstallPromptEvent; set({ canInstall: true }) })
  window.addEventListener('appinstalled', () => { installEvent = null; set({ canInstall: false, standalone: true }) })
  void requestPersistence()

  if (!('serviceWorker' in navigator) || process.env.NODE_ENV !== 'production') return
  navigator.serviceWorker.register(`/sw.js?v=${encodeURIComponent(version)}`).then((reg) => {
    registration = reg
    const watch = (w: ServiceWorker | null) => {
      if (!w) return
      w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) set({ updateReady: true }) })
    }
    if (reg.waiting && navigator.serviceWorker.controller) set({ updateReady: true })
    watch(reg.installing)
    reg.addEventListener('updatefound', () => watch(reg.installing))
    // Busca versiones nuevas cada 30 min mientras la caja está abierta.
    setInterval(() => { void reg.update().catch(() => undefined) }, 30 * 60_000)
  }).catch(() => undefined)

  // Guarda también los archivos que la app cargó bajo demanda (pantallas, modales).
  const report = () => navigator.serviceWorker?.controller?.postMessage({
    type: 'precache',
    urls: performance.getEntriesByType('resource').map((r) => new URL(r.name).pathname).filter((p) => p.startsWith('/_next/static/')),
  })
  window.addEventListener('load', () => setTimeout(report, 3000))
  setInterval(report, 5 * 60_000)

  let reloaded = false
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; window.location.reload() } })
}

/**
 * Activa la versión nueva y recarga. Solo debe llamarse SIN caja abierta (al
 * cerrar caja o desde Ajustes): nunca cambia la app en plena venta.
 */
export function applyUpdate(): boolean {
  const w = registration?.waiting
  if (!w) return false
  w.postMessage('activate-update')
  return true
}

export async function promptInstall(): Promise<boolean> {
  if (!installEvent) return false
  await installEvent.prompt()
  const { outcome } = await installEvent.userChoice
  installEvent = null
  set({ canInstall: false })
  return outcome === 'accepted'
}
