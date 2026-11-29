'use client'

/**
 * HU-322 · Formulario público de un trámite: campos del tipo + adjuntos, con
 * autorización de datos, honeypot y errores por campo accesibles.
 */
import { useId, useRef, useState } from 'react'
import Link from 'next/link'
import type { RequestFieldDef } from '@merkiai/database'
import { useT } from '@/components/i18n/I18nProvider'
import { track } from '@/lib/track'

export default function RequestForm({ typeKey, fields, typeName = null, marketingOptIn = false }: { typeKey: string; fields: RequestFieldDef[]; typeName?: string | null; marketingOptIn?: boolean }) {
  const t = useT('web.requests')
  const tf = useT('web.forms')
  const uid = useId()
  const started = useRef(Date.now())
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ number: string | null; trackUrl?: string } | null>(null)
  const [consent, setConsent] = useState(false)
  const [optIn, setOptIn] = useState(false)

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true); setMsg(''); setErrors({})
    const fd = new FormData(e.currentTarget)
    fd.set('consent', consent ? 'true' : 'false')
    if (marketingOptIn && optIn) fd.set('marketing_opt_in', 'true')
    fd.set('started_at', String(started.current))
    for (const [k, v] of new URLSearchParams(window.location.search).entries()) if (k.startsWith('utm_')) fd.set(k, v)
    try {
      const res = await fetch(`/api/requests/${encodeURIComponent(typeKey)}`, { method: 'POST', body: fd })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setErrors(d.fieldErrors ?? {}); setMsg(d.error ?? t('error')); return }
      track('Lead', { source: typeName ?? typeKey }) // E22 · HU-330
      setDone({ number: d.number, trackUrl: d.trackUrl })
    } catch { setMsg(t('error')) } finally { setBusy(false) }
  }

  if (done) {
    return (
      <div role="status" className="rounded-2xl bg-white p-8 shadow-sm space-y-3 text-center">
        <p className="font-display text-xl text-brand-primary">{t('sent_title')}</p>
        {done.number && <p className="font-brand text-brand-primary/70">{t('sent_number', { number: done.number })}</p>}
        <p className="font-brand text-sm text-brand-primary/60">{t('sent_hint')}</p>
        {done.trackUrl && <a href={done.trackUrl} className="inline-block rounded-full bg-brand-primary px-5 py-2 font-brand text-sm text-brand-cream">{t('track')}</a>}
      </div>
    )
  }

  const inputCls = 'w-full border border-brand-primary/20 rounded-xl px-4 py-2.5 font-brand text-sm text-brand-primary focus:outline-none focus:border-brand-primary aria-[invalid=true]:border-red-500'
  return (
    <form onSubmit={submit} noValidate encType="multipart/form-data" className="rounded-2xl bg-white p-6 sm:p-8 shadow-sm space-y-5">
      {fields.map((f) => {
        const id = `${uid}-${f.id}`
        const err = errors[f.id]
        const describedBy = [f.help ? `${id}-h` : '', err ? `${id}-e` : '', f.type === 'file' ? `${id}-f` : ''].filter(Boolean).join(' ') || undefined
        const common = { id, name: f.id, required: !!f.required, 'aria-invalid': err ? true : undefined, 'aria-describedby': describedBy }
        return (
          <div key={f.id}>
            {f.type === 'checkbox' ? (
              <label htmlFor={id} className="flex items-start gap-3 font-brand text-sm text-brand-primary">
                <input type="checkbox" value="true" {...common} className="mt-0.5 h-4 w-4" />
                <span>{f.label}{f.required && <span aria-hidden="true"> *</span>}</span>
              </label>
            ) : (
              <>
                <label htmlFor={id} className="block font-brand text-sm font-semibold text-brand-primary mb-1">{f.label}{f.required && <span aria-hidden="true"> *</span>}</label>
                {f.type === 'textarea' ? <textarea {...common} rows={5} className={inputCls} />
                  : f.type === 'select' ? (
                    <select {...common} defaultValue="" className={inputCls}>
                      <option value="">{tf('choose')}</option>
                      {(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  ) : f.type === 'file'
                    ? <input {...common} type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp,.docx" className="block w-full font-brand text-sm text-brand-primary file:mr-3 file:rounded-full file:border-0 file:bg-brand-primary/10 file:px-4 file:py-2 file:text-brand-primary" />
                    : <input {...common} type={f.type} autoComplete={f.type === 'email' ? 'email' : f.type === 'tel' ? 'tel' : undefined} className={inputCls} />}
              </>
            )}
            {f.type === 'file' && <p id={`${id}-f`} className="font-brand text-xs text-brand-primary/50 mt-1">{t('file_hint')}</p>}
            {f.help && <p id={`${id}-h`} className="font-brand text-xs text-brand-primary/50 mt-1">{f.help}</p>}
            {err && <p id={`${id}-e`} className="font-brand text-xs text-red-600 mt-1">{err}</p>}
          </div>
        )
      })}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label htmlFor={`${uid}-website`}>Website</label>
        <input id={`${uid}-website`} name="website" tabIndex={-1} autoComplete="off" />
      </div>
      <label htmlFor={`${uid}-consent`} className="flex items-start gap-3 font-brand text-xs text-brand-primary/70">
        <input id={`${uid}-consent`} type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-4 w-4" />
        <span>{tf('consent')} <Link href="/privacy" className="underline">{tf('privacy')}</Link></span>
      </label>
      {marketingOptIn && (
        <label htmlFor={`${uid}-optin`} className="flex items-start gap-3 font-brand text-xs text-brand-primary/70">
          <input id={`${uid}-optin`} type="checkbox" checked={optIn} onChange={(e) => setOptIn(e.target.checked)} className="mt-0.5 h-4 w-4" />
          <span>{tf('marketing_opt_in')}</span>
        </label>
      )}
      {errors._files && <p className="font-brand text-sm text-red-600">{errors._files}</p>}
      {msg && <p role="alert" className="font-brand text-sm text-red-600">{msg}</p>}
      <button type="submit" disabled={busy || !consent} className="w-full rounded-full bg-brand-primary px-6 py-3 font-brand text-sm font-semibold text-brand-cream hover:bg-brand-dark disabled:opacity-50">
        {busy ? tf('sending') : t('submit')}
      </button>
    </form>
  )
}
