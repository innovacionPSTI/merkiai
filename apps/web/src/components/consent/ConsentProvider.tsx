'use client'

/**
 * HU-152 · Estado del consentimiento en el navegador.
 * - Muestra el banner en la primera visita (si la tienda usa algo no esencial).
 * - `ConsentGate` monta lo no esencial solo con permiso (y lo desmonta al revocar).
 * - `openConsentPreferences()` reabre las preferencias desde cualquier enlace.
 */
import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { allows, consentCookieString, makeConsent, type Consent, type ConsentCategory } from '@/lib/consent'
import ConsentBanner from './ConsentBanner'

const OPEN_EVENT = 'merkiai:consent-open'

interface Ctx {
  consent: Consent | null
  needsConsent: boolean
  save: (choice: { analytics: boolean; marketing: boolean }) => void
  open: () => void
}
const ConsentContext = createContext<Ctx>({ consent: null, needsConsent: false, save: () => undefined, open: () => undefined })

export function openConsentPreferences() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(OPEN_EVENT))
}

export function useConsent() { return useContext(ConsentContext) }

export function ConsentProvider({ initial, needsConsent, children }: { initial: Consent | null; needsConsent: boolean; children: React.ReactNode }) {
  const [consent, setConsent] = useState<Consent | null>(initial)
  const [panel, setPanel] = useState<'banner' | 'prefs' | null>(needsConsent && !initial ? 'banner' : null)

  const save = useCallback((choice: { analytics: boolean; marketing: boolean }) => {
    const c = makeConsent(choice)
    document.cookie = consentCookieString(c, window.location.protocol === 'https:')
    setConsent(c)
    setPanel(null)
  }, [])
  const open = useCallback(() => setPanel('prefs'), [])

  useEffect(() => {
    window.addEventListener(OPEN_EVENT, open)
    return () => window.removeEventListener(OPEN_EVENT, open)
  }, [open])

  return (
    <ConsentContext.Provider value={{ consent, needsConsent, save, open }}>
      {children}
      {needsConsent && panel && (
        <ConsentBanner mode={panel} current={consent} onSave={save} onCustomize={() => setPanel('prefs')} onClose={consent ? () => setPanel(null) : undefined} />
      )}
    </ConsentContext.Provider>
  )
}

/** Monta `children` solo si el visitante aceptó la categoría. */
export function ConsentGate({ category, children }: { category: ConsentCategory; children: React.ReactNode }) {
  const { consent } = useConsent()
  return allows(consent, category) ? <>{children}</> : null
}

/** Enlace "Preferencias de cookies" (pie, privacidad). */
export function CookieSettingsButton({ className, label }: { className?: string; label: string }) {
  const { needsConsent } = useConsent()
  if (!needsConsent) return null
  return <button type="button" onClick={openConsentPreferences} className={className}>{label}</button>
}
