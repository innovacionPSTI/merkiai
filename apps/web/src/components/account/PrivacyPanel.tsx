'use client'

/**
 * HU-151 · "Tus datos": descargar copia (portabilidad) y eliminar la cuenta
 * (supresión con confirmación escrita). Conserva lo que la ley exige.
 */
import { useState } from 'react'
import { useT } from '@/components/i18n/I18nProvider'

export default function PrivacyPanel() {
  const t = useT('web.privacy')
  const [confirm, setConfirm] = useState('')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function erase() {
    setBusy(true); setError('')
    try {
      const res = await fetch('/api/account/privacy', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm }),
      })
      if (!res.ok) { setError((await res.json().catch(() => ({}))).error ?? t('error')); return }
      window.location.href = '/?cuenta=eliminada'
    } finally { setBusy(false) }
  }

  return (
    <section aria-labelledby="privacy-title" className="bg-white rounded-2xl p-6 shadow-sm space-y-4">
      <div>
        <h2 id="privacy-title" className="font-display text-xl text-brand-primary">{t('title')}</h2>
        <p className="font-brand text-sm text-brand-primary/60 mt-1">{t('intro')}</p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <a href="/api/account/privacy" download className="rounded-full border border-brand-primary/30 px-4 py-2 font-brand text-sm text-brand-primary hover:bg-brand-primary/5">
          {t('download')}
        </a>
        <span className="font-brand text-xs text-brand-primary/50">{t('download_hint')}</span>
      </div>

      <div className="border-t border-brand-primary/10 pt-4">
        {!open ? (
          <button type="button" onClick={() => setOpen(true)} className="font-brand text-sm text-red-600 underline">{t('delete')}</button>
        ) : (
          <div className="space-y-3">
            <p className="font-brand text-sm text-brand-primary/80">{t('delete_warning')}</p>
            <label className="block">
              <span className="font-brand text-xs font-semibold text-brand-primary block mb-1">{t('confirm_label')}</span>
              <input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off"
                className="w-full max-w-xs border border-red-300 rounded-xl px-3 py-2 font-brand text-sm focus:outline-none focus:border-red-500" />
            </label>
            {error && <p role="alert" className="font-brand text-sm text-red-600">{error}</p>}
            <div className="flex gap-2">
              <button type="button" onClick={erase} disabled={busy || confirm.trim().toUpperCase() !== 'ELIMINAR'}
                className="rounded-full bg-red-600 px-4 py-2 font-brand text-sm text-white disabled:opacity-40">
                {busy ? t('deleting') : t('delete_confirm')}
              </button>
              <button type="button" onClick={() => { setOpen(false); setConfirm('') }} className="rounded-full border border-brand-primary/20 px-4 py-2 font-brand text-sm text-brand-primary">{t('cancel')}</button>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
