'use client'

/**
 * E8/E29 · HU-527 · «Comunicaciones» en Mi cuenta: el cliente decide qué le
 * envía la tienda. Cada cambio queda en el historial de consentimiento.
 */
import { useEffect, useState } from 'react'
import { useT } from '@/components/i18n/I18nProvider'

type Channel = 'newsletter' | 'whatsapp' | 'sms'
interface Row { channel: Channel; granted: boolean; at: string | null }

export default function CommunicationPrefs() {
  const t = useT('web.communications')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [busy, setBusy] = useState<Channel | null>(null)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    let alive = true
    fetch('/api/account/communications', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive) setRows(d?.channels ?? []) })
      .catch(() => { if (alive) setRows([]) })
    return () => { alive = false }
  }, [])

  async function toggle(row: Row) {
    setBusy(row.channel); setMsg('')
    try {
      const res = await fetch('/api/account/communications', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ channel: row.channel, granted: !row.granted }),
      })
      const d = await res.json().catch(() => null)
      if (!res.ok || !d?.channels) { setMsg(t('error')); return }
      setRows(d.channels); setMsg(t('saved'))
    } finally { setBusy(null) }
  }

  return (
    <section aria-labelledby="comms-title" className="bg-white rounded-2xl p-6 shadow-sm space-y-4">
      <div>
        <h2 id="comms-title" className="font-display text-xl text-brand-primary">{t('title')}</h2>
        <p className="font-brand text-sm text-brand-primary/60 mt-1">{t('intro')}</p>
      </div>
      {rows === null ? (
        <p className="font-brand text-sm text-brand-primary/50">{t('loading')}</p>
      ) : (
        <ul className="divide-y divide-brand-primary/10">
          {rows.map((r) => (
            <li key={r.channel} className="flex items-center justify-between gap-4 py-3">
              <div>
                <p className="font-brand text-sm text-brand-primary">{t(r.channel)}</p>
                {r.granted && r.at && <p className="font-brand text-xs text-brand-primary/50">{t('since', { date: new Date(r.at).toLocaleDateString() })}</p>}
              </div>
              <button
                type="button" role="switch" aria-checked={r.granted} aria-label={t(r.channel)}
                disabled={busy !== null} onClick={() => toggle(r)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${r.granted ? 'bg-brand-primary' : 'bg-brand-primary/20'}`}
              >
                <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${r.granted ? 'translate-x-5' : 'translate-x-0.5'}`} />
                <span className="sr-only">{r.granted ? t('on') : t('off')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p role="status" aria-live="polite" className="font-brand text-xs text-brand-primary/60 min-h-4">{msg}</p>
    </section>
  )
}
