'use client'

/** E20 · HU-312 · inscripción: datos mínimos + autorización; el monto lo fija el servidor. */
import { useId, useRef, useState } from 'react'
import Link from 'next/link'
import { useT } from '@/components/i18n/I18nProvider'
import { track } from '@/lib/track'

export default function EnrollForm({ plan, planName, amount, currency, marketingOptIn = false }: { plan: string; planName: string; amount: number; currency: string; marketingOptIn?: boolean }) {
  const t = useT('web.memberships')
  const tf = useT('web.forms')
  const uid = useId()
  // Clave estable por intento: un doble clic o reintento no duplica la inscripción.
  const key = useRef(typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [consent, setConsent] = useState(false)
  const [optIn, setOptIn] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState('')
  const [state, setState] = useState<'idle' | 'sending' | 'redirecting' | 'trial'>('idle')

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setState('sending'); setMsg(''); setErrors({})
    try {
      const res = await fetch('/api/memberships/enroll', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan, name, email, consent, marketing_opt_in: marketingOptIn && optIn, idempotency_key: key.current }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setErrors(d.fieldErrors ?? {}); setMsg(d.error ?? t('error')); setState('idle'); return }
      track('InitiateCheckout', { value: amount, currency, source: planName })
      if (d.trial) { setState('trial'); return }
      if (typeof d.redirect === 'string' && /^https?:\/\//.test(d.redirect)) { setState('redirecting'); window.location.href = d.redirect; return }
      setMsg(t('error')); setState('idle')
    } catch { setMsg(t('error')); setState('idle') }
  }

  if (state === 'trial') {
    return (
      <div role="status" className="rounded-2xl bg-white p-8 shadow-sm text-center space-y-2">
        <p className="font-display text-xl text-brand-primary">{t('trial_title')}</p>
        <p className="font-brand text-sm text-brand-primary/70">{t('trial_hint')}</p>
      </div>
    )
  }
  const inputCls = 'w-full border border-brand-primary/20 rounded-xl px-4 py-2.5 font-brand text-sm text-brand-primary focus:outline-none focus:border-brand-primary aria-[invalid=true]:border-red-500'
  return (
    <form onSubmit={submit} noValidate className="rounded-2xl bg-white p-6 sm:p-8 shadow-sm space-y-5">
      <div>
        <label htmlFor={`${uid}-n`} className="block font-brand text-sm font-semibold text-brand-primary mb-1">{t('name')} <span aria-hidden="true">*</span></label>
        <input id={`${uid}-n`} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required aria-invalid={errors.name ? true : undefined} aria-describedby={errors.name ? `${uid}-ne` : undefined} className={inputCls} />
        {errors.name && <p id={`${uid}-ne`} className="font-brand text-xs text-red-600 mt-1">{errors.name}</p>}
      </div>
      <div>
        <label htmlFor={`${uid}-e`} className="block font-brand text-sm font-semibold text-brand-primary mb-1">{t('email')} <span aria-hidden="true">*</span></label>
        <input id={`${uid}-e`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required aria-invalid={errors.email ? true : undefined} aria-describedby={errors.email ? `${uid}-ee` : undefined} className={inputCls} />
        {errors.email && <p id={`${uid}-ee`} className="font-brand text-xs text-red-600 mt-1">{errors.email}</p>}
      </div>
      <label htmlFor={`${uid}-c`} className="flex items-start gap-3 font-brand text-xs text-brand-primary/70">
        <input id={`${uid}-c`} type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} aria-invalid={errors.consent ? true : undefined} className="mt-0.5 h-4 w-4" />
        <span>{tf('consent')} <Link href="/privacy" className="underline">{tf('privacy')}</Link></span>
      </label>
      {marketingOptIn && (
        <label htmlFor={`${uid}-o`} className="flex items-start gap-3 font-brand text-xs text-brand-primary/70">
          <input id={`${uid}-o`} type="checkbox" checked={optIn} onChange={(e) => setOptIn(e.target.checked)} className="mt-0.5 h-4 w-4" />
          <span>{tf('marketing_opt_in')}</span>
        </label>
      )}
      {msg && <p role="alert" className="font-brand text-sm text-red-600">{msg}</p>}
      <button type="submit" disabled={state !== 'idle' || !consent} className="w-full rounded-full bg-brand-primary px-6 py-3 font-brand text-sm font-semibold text-brand-cream hover:bg-brand-dark disabled:opacity-50">
        {state === 'redirecting' ? t('redirecting') : state === 'sending' ? t('sending') : t('submit')}
      </button>
    </form>
  )
}
