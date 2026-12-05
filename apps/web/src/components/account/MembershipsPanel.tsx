'use client'

/** E20 · HU-314 · Mis membresías: estado, vigencia, cuota pendiente, pagos y cancelación según la política. */
import { useState } from 'react'
import { formatMoney, formatDate } from '@merkiai/i18n'
import { useT } from '@/components/i18n/I18nProvider'
import type { AccountMembership } from '@/lib/account-memberships'

const BADGE: Record<string, string> = {
  active: 'bg-green-100 text-green-800', trialing: 'bg-blue-100 text-blue-800', past_due: 'bg-amber-100 text-amber-900',
  suspended: 'bg-red-100 text-red-800', ended: 'bg-gray-100 text-gray-700', pending: 'bg-gray-100 text-gray-700',
}

export default function MembershipsPanel({ initial }: { initial: AccountMembership[] }) {
  const t = useT('web.memberships')
  const [items, setItems] = useState(initial)
  const [confirming, setConfirming] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!items.length) return null

  async function cancel(id: number) {
    setBusy(true); setError('')
    try {
      const res = await fetch('/api/account/memberships', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, action: 'cancel' }) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setError(d.error ?? ''); return }
      const r = await fetch('/api/account/memberships').then((x) => x.json()).catch(() => null)
      if (r?.memberships) setItems(r.memberships)
      setConfirming(null)
    } finally { setBusy(false) }
  }

  return (
    <section aria-labelledby="mis-membresias" className="bg-white rounded-2xl shadow-sm overflow-hidden">
      <h2 id="mis-membresias" className="font-brand font-semibold text-brand-primary px-6 py-4 border-b border-brand-primary/8">{t('account_title')}</h2>
      <ul className="divide-y divide-brand-primary/8">
        {items.map((m) => (
          <li key={m.id} className="px-6 py-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-brand font-semibold text-brand-primary">{m.planName}</p>
              <span className={`rounded-full px-2.5 py-0.5 font-brand text-xs ${BADGE[m.status] ?? ''}`}>{t(`st_${m.status}`)}</span>
            </div>
            {m.currentPeriodEnd && m.status !== 'ended' && (
              <p className="font-brand text-sm text-brand-primary/70">{m.cancelAtPeriodEnd ? t('cancel_scheduled', { date: formatDate(m.currentPeriodEnd) }) : t('until', { date: formatDate(m.currentPeriodEnd) })}</p>
            )}
            {m.pending && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-brand-cream px-4 py-3">
                <p className="font-brand text-sm text-brand-primary">{t('pending_charge', { amount: formatMoney(m.pending.amount, { currency: m.currency }), date: formatDate(m.pending.dueAt) })}</p>
                {m.pending.payUrl && <a href={m.pending.payUrl} className="rounded-full bg-brand-primary px-4 py-1.5 font-brand text-sm text-brand-cream">{t('pay')}</a>}
              </div>
            )}
            <p className="font-brand text-xs text-brand-primary/50">{m.collection === 'subscription' ? t('method_subscription') : t('method_link')}</p>
            {m.history.length > 0 && (
              <details className="font-brand text-sm">
                <summary className="cursor-pointer text-brand-primary/70">{t('history')}</summary>
                <ul className="mt-2 space-y-1">
                  {m.history.map((h) => (
                    <li key={h.cycle} className="flex justify-between text-brand-primary/80">
                      <span>{t('cycle', { cycle: h.cycle })} · {h.paidAt ? formatDate(h.paidAt) : ''}</span>
                      <span>{formatMoney(h.amount, { currency: m.currency })}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {m.status !== 'ended' && !m.cancelAtPeriodEnd && (
              m.selfCancel === 'none' ? <p className="font-brand text-xs text-brand-primary/50">{t('cancel_help')}</p>
              : confirming === m.id ? (
                <div className="rounded-xl border border-red-200 p-4 space-y-3">
                  <p className="font-brand text-sm text-brand-primary">{m.selfCancel === 'immediate' || !m.currentPeriodEnd ? t('cancel_now') : t('cancel_end', { date: formatDate(m.currentPeriodEnd) })}</p>
                  {error && <p role="alert" className="font-brand text-sm text-red-600">{error}</p>}
                  <div className="flex gap-2">
                    <button type="button" disabled={busy} onClick={() => cancel(m.id)} className="rounded-full bg-red-600 px-4 py-1.5 font-brand text-sm text-white disabled:opacity-50">{t('cancel_confirm')}</button>
                    <button type="button" onClick={() => setConfirming(null)} className="rounded-full border border-brand-primary/20 px-4 py-1.5 font-brand text-sm text-brand-primary">{t('keep')}</button>
                  </div>
                </div>
              ) : (
                <button type="button" onClick={() => setConfirming(m.id)} className="font-brand text-sm text-red-700 underline">{t('cancel')}</button>
              )
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
