'use client'

/** HU-167 · Mis puntos: saldo, regla, canje a saldo a favor y movimientos. */
import { useEffect, useState } from 'react'
import { formatMoney, formatDate } from '@merkiai/i18n'
import { useT } from '@/components/i18n/I18nProvider'

interface Data {
  enabled: boolean
  program?: { spendPerPoint: number; pointValue: number; minRedeemPoints: number }
  balance?: number
  storeCredit?: number
  currency?: string
  entries?: Array<{ id: number; delta: number; reason: 'earn' | 'reversal' | 'redeem' | 'adjust'; created_at: string }>
}

const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '')

export default function LoyaltyPanel() {
  const t = useT('web.loyalty')
  const [d, setD] = useState<Data | null>(null)
  const [points, setPoints] = useState('')
  const [key, setKey] = useState(newKey)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const load = () => fetch('/api/account/loyalty').then((r) => (r.ok ? r.json() : null)).then((x) => x && setD(x)).catch(() => undefined)
  useEffect(() => { void load() }, [])
  if (!d?.enabled || !d.program) return null

  const money = (n: number) => formatMoney(n, { currency: d.currency })
  const balance = d.balance ?? 0
  const canRedeem = balance >= d.program.minRedeemPoints

  async function redeem(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setMsg(null)
    try {
      const r = await fetch('/api/account/loyalty', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ points: Number(points), key }) })
      const x = await r.json().catch(() => ({}))
      if (x.ok) {
        setMsg({ ok: true, text: t('redeemed', { amount: money(x.credit) }) })
        setPoints(''); setKey(newKey()); await load()
      } else {
        const text = x.reason === 'min' ? t('err_min', { min: x.min ?? d!.program!.minRedeemPoints }) : x.reason === 'balance' ? t('err_balance') : x.reason === 'disabled' ? t('err_disabled') : t('error')
        setMsg({ ok: false, text })
        // Un fallo sin efecto permite reintentar con la misma clave (idempotente); una nueva cantidad usa clave nueva.
      }
    } finally { setBusy(false) }
  }

  return (
    <section aria-labelledby="mis-puntos" className="bg-white rounded-2xl shadow-sm overflow-hidden">
      <h2 id="mis-puntos" className="font-brand font-semibold text-brand-primary px-6 py-4 border-b border-brand-primary/8">{t('title')}</h2>
      <div className="px-6 py-5 space-y-4">
        <div>
          <p className="font-display text-3xl text-brand-primary">{t('balance', { points: balance.toLocaleString() })}</p>
          <p className="font-brand text-sm text-brand-primary/60">{t('value', { amount: money(Math.max(0, balance) * d.program.pointValue) })}</p>
          <p className="font-brand text-xs text-brand-primary/50 mt-1">{t('rule', { amount: money(d.program.spendPerPoint) })} {t('min', { min: d.program.minRedeemPoints })}</p>
        </div>
        {canRedeem && (
          <form onSubmit={redeem} className="flex flex-wrap items-end gap-3">
            <label className="font-brand text-sm text-brand-primary">{t('redeem_label')}
              <input type="number" min={d.program.minRedeemPoints} max={balance} step={1} required value={points}
                onChange={(e) => { setPoints(e.target.value); setKey(newKey()) }}
                className="mt-1 block w-40 rounded-xl border border-brand-primary/20 px-3 py-2 font-brand text-sm" />
            </label>
            <button type="submit" disabled={busy} className="rounded-full bg-brand-primary px-5 py-2 font-brand text-sm text-brand-cream disabled:opacity-60">{busy ? t('redeeming') : t('redeem')}</button>
          </form>
        )}
        {msg && <p role="status" className={`font-brand text-sm ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>{msg.text}</p>}
        {(d.storeCredit ?? 0) > 0 && <p className="font-brand text-sm text-brand-primary/70">{t('credit', { amount: money(d.storeCredit ?? 0) })}</p>}
        <details className="font-brand text-sm">
          <summary className="cursor-pointer text-brand-primary/70">{t('history')}</summary>
          {!d.entries?.length ? <p className="mt-2 text-brand-primary/50">{t('empty')}</p> : (
            <ul className="mt-2 space-y-1">
              {d.entries.map((e) => (
                <li key={e.id} className="flex justify-between gap-2 text-brand-primary/80">
                  <span>{formatDate(e.created_at)} · {t(`r_${e.reason}`)}</span>
                  <span className={e.delta > 0 ? 'text-green-700' : 'text-red-700'}>{e.delta > 0 ? '+' : ''}{e.delta.toLocaleString()}</span>
                </li>
              ))}
            </ul>
          )}
        </details>
      </div>
    </section>
  )
}
