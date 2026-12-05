'use client'

/** HU-322 · Seguimiento de un trámite con número + código (enlace del correo). */
import { useEffect, useState } from 'react'
import { formatDateTime } from '@merkiai/i18n'
import { useT, useLocale } from '@/components/i18n/I18nProvider'

interface Track { certificateCode?: string | null; number: string; typeName: string; statusLabel: string; terminal: boolean; createdAt: string; events: Array<{ label: string | null; comment: string | null; createdAt: string }> }

export default function TrackRequestPage() {
  const t = useT('web.requests')
  const locale = useLocale()
  const [number, setNumber] = useState('')
  const [token, setToken] = useState('')
  const [data, setData] = useState<Track | null>(null)
  const [error, setError] = useState('')

  async function load(n: string, tk: string) {
    setError(''); setData(null)
    const res = await fetch(`/api/requests/track?n=${encodeURIComponent(n)}&t=${encodeURIComponent(tk)}`)
    const d = await res.json().catch(() => ({}))
    if (!res.ok) { setError(d.error ?? t('not_found')); return }
    setData(d)
  }
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search)
    const n = sp.get('n') ?? '', tk = sp.get('t') ?? ''
    setNumber(n); setToken(tk)
    if (n && tk) void load(n, tk)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const inputCls = 'w-full border border-brand-primary/20 rounded-xl px-4 py-2.5 font-brand text-sm text-brand-primary focus:outline-none focus:border-brand-primary'
  return (
    <div className="bg-brand-cream min-h-screen pt-24 pb-16">
      <div className="max-w-xl mx-auto px-4 sm:px-6 space-y-6">
        <h1 className="font-display text-brand-primary text-3xl">{t('track_title')}</h1>
        <form onSubmit={(e) => { e.preventDefault(); void load(number, token) }} className="rounded-2xl bg-white p-6 shadow-sm space-y-4">
          <div>
            <label htmlFor="trk-n" className="block font-brand text-sm font-semibold text-brand-primary mb-1">{t('number')}</label>
            <input id="trk-n" value={number} onChange={(e) => setNumber(e.target.value)} placeholder="SOL-261129-ABCD" className={inputCls} />
          </div>
          <div>
            <label htmlFor="trk-t" className="block font-brand text-sm font-semibold text-brand-primary mb-1">{t('code')}</label>
            <input id="trk-t" value={token} onChange={(e) => setToken(e.target.value)} className={inputCls} />
            <p className="font-brand text-xs text-brand-primary/50 mt-1">{t('code_hint')}</p>
          </div>
          <button type="submit" className="rounded-full bg-brand-primary px-5 py-2 font-brand text-sm text-brand-cream">{t('check')}</button>
          {error && <p role="alert" className="font-brand text-sm text-red-600">{error}</p>}
        </form>
        {data && (
          <section aria-live="polite" className="rounded-2xl bg-white p-6 shadow-sm space-y-4">
            <div>
              <p className="font-brand text-xs text-brand-primary/50">{data.typeName} · {data.number}</p>
              <p className="font-display text-2xl text-brand-primary">{data.statusLabel}</p>
            </div>
            {data.certificateCode && (
              <div className="flex flex-wrap gap-2">
                <a href={`/api/certificates/pdf?n=${encodeURIComponent(number)}&t=${encodeURIComponent(token)}`} className="rounded-full bg-brand-primary px-4 py-2 font-brand text-sm text-brand-cream">{t('download_certificate')}</a>
                <a href={`/verificar/${data.certificateCode}`} className="rounded-full border border-brand-primary/30 px-4 py-2 font-brand text-sm text-brand-primary">{t('verify_certificate')}</a>
              </div>
            )}
            <ol className="space-y-3 border-l border-brand-primary/15 pl-4">
              {data.events.map((e, i) => (
                <li key={i}>
                  <p className="font-brand text-xs text-brand-primary/50">{formatDateTime(e.createdAt, { locale })}</p>
                  {e.label && <p className="font-brand text-sm font-semibold text-brand-primary">{e.label}</p>}
                  {e.comment && <p className="font-brand text-sm text-brand-primary/80 whitespace-pre-wrap">{e.comment}</p>}
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
    </div>
  )
}
