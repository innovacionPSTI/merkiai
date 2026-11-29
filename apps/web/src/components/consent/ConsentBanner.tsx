'use client'

/**
 * HU-152 · Banner de consentimiento + panel de preferencias por categoría.
 * Rechazar es tan fácil como aceptar (mismo nivel visual). Accesible: región
 * etiquetada, foco al abrir, interruptores con nombre y descripción.
 */
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useT } from '@/components/i18n/I18nProvider'
import type { Consent } from '@/lib/consent'

export default function ConsentBanner({ mode, current, onSave, onCustomize, onClose }: {
  mode: 'banner' | 'prefs'
  current: Consent | null
  onSave: (c: { analytics: boolean; marketing: boolean }) => void
  onCustomize: () => void
  onClose?: () => void
}) {
  const t = useT('web.consent')
  const [analytics, setAnalytics] = useState(current?.analytics ?? false)
  const [marketing, setMarketing] = useState(current?.marketing ?? false)
  const ref = useRef<HTMLDivElement>(null)
  // El banner inicial no roba el foco (el primer Tab sigue siendo «Saltar al
  // contenido»); al abrir las preferencias a propósito, el foco va al panel.
  useEffect(() => { if (mode === 'prefs') ref.current?.focus() }, [mode])

  const btn = 'rounded-full px-4 py-2 font-brand text-sm font-medium transition-colors'
  const primary = `${btn} bg-brand-primary text-brand-cream hover:bg-brand-dark`
  const secondary = `${btn} border border-brand-primary/30 text-brand-primary hover:bg-brand-primary/5`

  const row = (id: string, title: string, desc: string, checked: boolean, onChange?: (v: boolean) => void) => (
    <div className="flex items-start justify-between gap-4 py-3 border-t border-brand-primary/10">
      <div>
        <p id={`${id}-t`} className="font-brand text-sm font-semibold text-brand-primary">{title}</p>
        <p id={`${id}-d`} className="font-brand text-xs text-brand-primary/60 mt-0.5">{desc}</p>
      </div>
      {onChange ? (
        <input id={id} type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)}
          aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`} className="mt-1 h-5 w-5 accent-[rgb(var(--brand-primary))]" />
      ) : (
        <span className="font-brand text-xs text-brand-primary/50 whitespace-nowrap">{t('always_on')}</span>
      )}
    </div>
  )

  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="region"
      aria-label={t('title')}
      className="fixed inset-x-3 bottom-3 z-[90] mx-auto max-w-2xl rounded-2xl bg-white p-5 shadow-2xl ring-1 ring-black/5 focus:outline-none sm:inset-x-6"
    >
      <div className="flex items-start justify-between gap-4">
        <h2 className="font-display text-lg text-brand-primary">{t('title')}</h2>
        {onClose && (
          <button type="button" onClick={onClose} aria-label={t('close')} className="text-brand-primary/50 hover:text-brand-primary">✕</button>
        )}
      </div>
      <p className="font-brand text-sm text-brand-primary/70 mt-1">
        {t('body')} <Link href="/privacy" className="underline">{t('privacy_link')}</Link>
      </p>

      {mode === 'prefs' && (
        <div className="mt-3">
          {row('consent-essential', t('essential'), t('essential_desc'), true)}
          {row('consent-analytics', t('analytics'), t('analytics_desc'), analytics, setAnalytics)}
          {row('consent-marketing', t('marketing'), t('marketing_desc'), marketing, setMarketing)}
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2 justify-end">
        <button type="button" onClick={() => onSave({ analytics: false, marketing: false })} className={secondary}>{t('reject')}</button>
        {mode === 'banner'
          ? <button type="button" onClick={onCustomize} className={secondary}>{t('preferences')}</button>
          : <button type="button" onClick={() => onSave({ analytics, marketing })} className={secondary}>{t('save')}</button>}
        <button type="button" onClick={() => onSave({ analytics: true, marketing: true })} className={primary}>{t('accept_all')}</button>
      </div>
    </div>
  )
}
