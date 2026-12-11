'use client'
/**
 * E23 · HU-341 · cuenta una visita por página (y por sub-portal en el servidor).
 * Solo envía la ruta: sin cookies, sin identificadores ni datos personales, por
 * eso no depende del consentimiento de cookies. Las rutas privadas no se cuentan.
 */
import { useEffect } from 'react'
import { usePathname } from 'next/navigation'

const SKIP = /^\/(api|account|cuenta|checkout|cart|carrito|login|register|reset-password|handler|pagar-saldo|archivos)(\/|$)/

export default function PageViewBeacon() {
  const pathname = usePathname()
  useEffect(() => {
    if (!pathname || SKIP.test(pathname)) return
    const body = JSON.stringify({ path: pathname })
    try {
      if (!navigator.sendBeacon?.('/api/pv', new Blob([body], { type: 'application/json' }))) {
        void fetch('/api/pv', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => undefined)
      }
    } catch { /* nunca rompe la página */ }
  }, [pathname])
  return null
}
