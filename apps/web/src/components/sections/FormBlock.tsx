'use client'

/**
 * HU-320 · Formulario interactivo: validación básica en el navegador (la real es
 * en el servidor), errores por campo accesibles, honeypot anti-spam, UTM de la
 * URL y autorización de datos obligatoria (Ley 1581).
 */
import { useId, useRef, useState } from 'react'
import Link from 'next/link'
import type { FormFieldDef } from '@merkiai/database'
import { useT } from '@/components/i18n/I18nProvider'
import { track } from '@/lib/track'

export default function FormBlock({ sectionId, fields, submitLabel, consentText, successMessage, formName = null, marketingOptIn = false }: {
  sectionId: number; fields: FormFieldDef[]; submitLabel: string | null; consentText: string | null; successMessage: string | null
  formName?: string | null; marketingOptIn?: boolean
}) {
  const t = useT('web.forms')
  const uid = useId()
  const startedAt = useRef(Date.now())
  const [values, setValues] = useState<Record<string, string | boolean>>({})
  const [consent, setConsent] = useState(false)
  const [optIn, setOptIn] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [status, setStatus] = useState<'idle' | 'sending' | 'done'>('idle')
  const [message, setMessage] = useState('')
  const [website, setWebsite] = useState('')

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setStatus('sending'); setMessage(''); setErrors({})
    const utm = Object.fromEntries(new URLSearchParams(window.location.search).entries())
    try {
      const res = await fetch('/api/forms', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ section_id: sectionId, values, consent, marketing_opt_in: marketingOptIn && optIn, website, started_at: startedAt.current, utm }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        setErrors(d.fieldErrors ?? {}); setMessage(d.error ?? t('error')); setStatus('idle')
        return
      }
      track('Lead', { source: formName ?? undefined }) // E22 · HU-330
      setStatus('done'); setMessage(d.message ?? successMessage ?? t('success'))
    } catch {
      setMessage(t('error')); setStatus('idle')
    }
  }

  if (status === 'done') {
    return <p role="status" className="rounded-2xl bg-white p-8 text-center font-brand text-brand-primary shadow-sm">{message}</p>
  }

  const inputCls = 'w-full border border-brand-primary/20 rounded-xl px-4 py-2.5 font-brand text-sm text-brand-primary focus:outline-none focus:border-brand-primary aria-[invalid=true]:border-red-500'
  return (
    <form onSubmit={submit} noValidate className="rounded-2xl bg-white p-6 sm:p-8 shadow-sm space-y-5">
      {fields.map((f) => {
        const id = `${uid}-${f.name}`
        const err = errors[f.name]
        const describedBy = [f.help ? `${id}-help` : '', err ? `${id}-err` : ''].filter(Boolean).join(' ') || undefined
        const common = { id, name: f.name, required: f.required, 'aria-invalid': err ? true : undefined, 'aria-describedby': describedBy }
        const val = (values[f.name] ?? '') as string
        const set = (v: string | boolean) => setValues((s) => ({ ...s, [f.name]: v }))
        return (
          <div key={f.name}>
            {f.type === 'checkbox' ? (
              <label htmlFor={id} className="flex items-start gap-3 font-brand text-sm text-brand-primary">
                <input type="checkbox" {...common} checked={values[f.name] === true} onChange={(e) => set(e.target.checked)} className="mt-0.5 h-4 w-4" />
                <span>{f.label}{f.required && <span aria-hidden="true"> *</span>}</span>
              </label>
            ) : (
              <>
                <label htmlFor={id} className="block font-brand text-sm font-semibold text-brand-primary mb-1">
                  {f.label}{f.required && <span aria-hidden="true"> *</span>}
                </label>
                {f.type === 'textarea' ? (
                  <textarea {...common} rows={5} value={val} placeholder={f.placeholder ?? undefined} onChange={(e) => set(e.target.value)} className={inputCls} />
                ) : f.type === 'select' ? (
                  <select {...common} value={val} onChange={(e) => set(e.target.value)} className={inputCls}>
                    <option value="">{f.placeholder || t('choose')}</option>
                    {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
                  </select>
                ) : (
                  <input {...common} type={f.type} value={val} placeholder={f.placeholder ?? undefined} onChange={(e) => set(e.target.value)}
                    autoComplete={f.type === 'email' ? 'email' : f.type === 'tel' ? 'tel' : undefined} className={inputCls} />
                )}
              </>
            )}
            {f.help && <p id={`${id}-help`} className="font-brand text-xs text-brand-primary/50 mt-1">{f.help}</p>}
            {err && <p id={`${id}-err`} className="font-brand text-xs text-red-600 mt-1">{err}</p>}
          </div>
        )
      })}

      {/* Honeypot: invisible para personas, los bots suelen llenarlo. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label htmlFor={`${uid}-website`}>Website</label>
        <input id={`${uid}-website`} tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
      </div>

      <label htmlFor={`${uid}-consent`} className="flex items-start gap-3 font-brand text-xs text-brand-primary/70">
        <input id={`${uid}-consent`} type="checkbox" required checked={consent} onChange={(e) => setConsent(e.target.checked)}
          aria-invalid={errors.consent ? true : undefined} className="mt-0.5 h-4 w-4" />
        <span>{consentText ?? t('consent')} <Link href="/privacy" className="underline">{t('privacy')}</Link></span>
      </label>

      {marketingOptIn && (
        <label htmlFor={`${uid}-optin`} className="flex items-start gap-3 font-brand text-xs text-brand-primary/70">
          <input id={`${uid}-optin`} type="checkbox" checked={optIn} onChange={(e) => setOptIn(e.target.checked)} className="mt-0.5 h-4 w-4" />
          <span>{t('marketing_opt_in')}</span>
        </label>
      )}

      {message && <p role="alert" className="font-brand text-sm text-red-600">{message}</p>}

      <button type="submit" disabled={status === 'sending' || !consent}
        className="w-full rounded-full bg-brand-primary px-6 py-3 font-brand text-sm font-semibold text-brand-cream hover:bg-brand-dark disabled:opacity-50">
        {status === 'sending' ? t('sending') : (submitLabel || t('submit'))}
      </button>
    </form>
  )
}
