'use client'

/**
 * E22 · HU-331 · Atribución de primer toque.
 * Recuerda la campaña (UTM / gclid / fbclid) de la PRIMERA llegada y la guarda
 * en la cookie `mk_utm` (90 días) cuando hay consentimiento de Analítica. El
 * servidor la copia al pedido, al lead y a la solicitud. Si el permiso llega
 * después de navegar, se usa la URL de aterrizaje recordada en memoria.
 */
import { useEffect } from 'react'
import { utmFromSearch, UTM_COOKIE } from '@merkiai/database/attribution'
import { useConsent } from '@/components/consent/ConsentProvider'
import { allows } from '@/lib/consent'

const MAX_AGE = 60 * 60 * 24 * 90
let landing: { search: string; path: string } | null = null

export default function AttributionCapture() {
  const { consent } = useConsent()
  const ok = allows(consent, 'analytics')

  useEffect(() => {
    if (!landing) landing = { search: window.location.search, path: window.location.pathname }
  }, [])

  useEffect(() => {
    if (!ok || !landing) return
    if (document.cookie.split('; ').some((c) => c.startsWith(`${UTM_COOKIE}=`))) return // primer toque: no se pisa
    const utm = utmFromSearch(landing.search, landing.path)
    if (!utm) return
    const secure = window.location.protocol === 'https:' ? '; Secure' : ''
    document.cookie = `${UTM_COOKIE}=${encodeURIComponent(JSON.stringify(utm))}; Path=/; Max-Age=${MAX_AGE}; SameSite=Lax${secure}`
  }, [ok])

  return null
}
