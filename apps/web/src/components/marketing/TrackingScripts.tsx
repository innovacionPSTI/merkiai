'use client'

/**
 * E22 · HU-330 · Gestor de píxeles por consentimiento (HU-152).
 * - Analítica: Google Analytics 4 y Microsoft Clarity.
 * - Marketing: Meta Pixel y LinkedIn Insight.
 * Se cargan solo tras el permiso de su categoría (los scripts creados por el
 * bundle con nonce los habilita `strict-dynamic` de la CSP). Al revocar se
 * desactiva GA4 y se pide la recarga para descargar el resto.
 * Los IDs llegan validados por formato desde el servidor (sanitizeTracking).
 */
import { useEffect } from 'react'
import { useConsent } from '@/components/consent/ConsentProvider'
import { allows } from '@/lib/consent'

export interface TrackingIds { ga4_id?: string; meta_pixel_id?: string; clarity_id?: string; linkedin_partner_id?: string }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyWin = Window & Record<string, any>
const loaded = new Set<string>()

function addScript(key: string, src: string) {
  if (loaded.has(key)) return
  loaded.add(key)
  const s = document.createElement('script')
  s.async = true
  s.src = src
  document.head.appendChild(s)
}

function loadGa4(id: string) {
  const w = window as AnyWin
  w[`ga-disable-${id}`] = false
  if (loaded.has('ga4')) return
  w.dataLayer = w.dataLayer || []
  // eslint-disable-next-line prefer-rest-params
  w.gtag = function gtag() { w.dataLayer.push(arguments) }
  w.gtag('js', new Date())
  w.gtag('config', id, { anonymize_ip: true })
  addScript('ga4', `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`)
}

function loadClarity(id: string) {
  const w = window as AnyWin
  if (loaded.has('clarity')) return
  w.clarity = w.clarity || function clarity(...a: unknown[]) { (w.clarity.q = w.clarity.q || []).push(a) }
  addScript('clarity', `https://www.clarity.ms/tag/${encodeURIComponent(id)}`)
}

function loadMeta(id: string) {
  const w = window as AnyWin
  if (loaded.has('meta')) return
  if (!w.fbq) {
    // Stub oficial de Meta: encola llamadas hasta que carga fbevents.js.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fbq: any = function (...a: unknown[]) { fbq.callMethod ? fbq.callMethod(...a) : fbq.queue.push(a) }
    fbq.queue = []; fbq.push = fbq; fbq.loaded = true; fbq.version = '2.0'
    w.fbq = fbq; w._fbq = fbq
  }
  w.fbq('init', id)
  w.fbq('track', 'PageView')
  addScript('meta', 'https://connect.facebook.net/en_US/fbevents.js')
}

function loadLinkedIn(id: string) {
  const w = window as AnyWin
  if (loaded.has('linkedin')) return
  w._linkedin_partner_id = id
  w._linkedin_data_partner_ids = [...(w._linkedin_data_partner_ids || []), id]
  if (!w.lintrk) {
    const l = function lintrk(a: unknown, b: unknown) { l.q.push([a, b]) } as unknown as { (a: unknown, b: unknown): void; q: unknown[] }
    l.q = []
    w.lintrk = l
  }
  addScript('linkedin', 'https://snap.licdn.com/li.lms-analytics/insight.min.js')
}

export default function TrackingScripts({ ids }: { ids: TrackingIds }) {
  const { consent } = useConsent()
  const analytics = allows(consent, 'analytics')
  const marketing = allows(consent, 'marketing')

  useEffect(() => {
    const w = window as AnyWin
    if (analytics) {
      if (ids.ga4_id) loadGa4(ids.ga4_id)
      if (ids.clarity_id) loadClarity(ids.clarity_id)
    } else if (ids.ga4_id) {
      w[`ga-disable-${ids.ga4_id}`] = true
    }
    if (marketing) {
      if (ids.meta_pixel_id) loadMeta(ids.meta_pixel_id)
      if (ids.linkedin_partner_id) loadLinkedIn(ids.linkedin_partner_id)
    } else if (loaded.has('meta') || loaded.has('linkedin')) {
      // Revocado: sin recarga no se pueden descargar; se anulan los envíos.
      w.fbq = undefined; w.lintrk = undefined
    }
  }, [analytics, marketing, ids.ga4_id, ids.clarity_id, ids.meta_pixel_id, ids.linkedin_partner_id])

  return null
}
