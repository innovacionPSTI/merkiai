'use client'

/**
 * HU-155 · Envía las Core Web Vitals reales (LCP, INP, CLS, FCP, TTFB) de cada
 * página a `/api/vitals`. Sin datos personales (solo ruta, métrica, valor y si es
 * móvil); se agrupan y se mandan con `sendBeacon` al ocultar la página.
 * Muestreo con `NEXT_PUBLIC_VITALS_SAMPLE_RATE` (0–1, por defecto 1).
 */
import { useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'
import { useReportWebVitals } from 'next/web-vitals'

const RATE = Math.min(1, Math.max(0, Number(process.env.NEXT_PUBLIC_VITALS_SAMPLE_RATE ?? 1)))

export default function WebVitalsReporter() {
  const pathname = usePathname()
  const queue = useRef<Array<{ name: string; value: number; route: string; device: string }>>([])
  const sampled = useRef<boolean>(typeof window !== 'undefined' ? Math.random() < RATE : false)

  useReportWebVitals((m) => {
    if (!sampled.current || !['LCP', 'INP', 'CLS', 'FCP', 'TTFB'].includes(m.name)) return
    const device = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 767px)').matches ? 'mobile' : 'desktop'
    queue.current.push({ name: m.name, value: m.value, route: window.location.pathname, device })
  })

  useEffect(() => {
    const flush = () => {
      if (!queue.current.length) return
      const body = JSON.stringify({ samples: queue.current.splice(0, 10) })
      try {
        if (navigator.sendBeacon) navigator.sendBeacon('/api/vitals', new Blob([body], { type: 'application/json' }))
        else void fetch('/api/vitals', { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'application/json' } })
      } catch { /* medir nunca debe romper la página */ }
    }
    const onHide = () => { if (document.visibilityState === 'hidden') flush() }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', flush)
    return () => { flush(); document.removeEventListener('visibilitychange', onHide); window.removeEventListener('pagehide', flush) }
  }, [pathname])

  return null
}
