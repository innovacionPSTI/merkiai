'use client'
/**
 * HU-167 · Fidelización: reglas del programa, resumen del libro de puntos,
 * clientes con más puntos y consulta/ajuste por cliente.
 */
import { useState } from 'react'
import { T, useTx } from '@merkiai/ui'
import { formatMoney, formatDate } from '@merkiai/i18n'

interface Program { enabled: boolean; spendPerPoint: number; pointValue: number; minRedeemPoints: number }
interface Summary {
  issued: number; redeemed: number; reversed: number; adjusted: number; outstanding: number; liability: number; members: number
  top: Array<{ customerId: string; name: string | null; email: string | null; balance: number }>
}
interface Entry { id: number; delta: number; reason: 'earn' | 'reversal' | 'redeem' | 'adjust'; note: string | null; created_at: string }

const input = 'w-full rounded-lg border border-gray-200 px-3 py-2 text-sm'
const REASON: Record<Entry['reason'], string> = { earn: 'Compra', reversal: 'Reverso', redeem: 'Canje', adjust: 'Ajuste' }

export default function LoyaltyClient({ initialProgram, initialSummary, canEdit }: { initialProgram: Program; initialSummary: Summary | null; canEdit: boolean }) {
  const tx = useTx()
  const [p, setP] = useState(initialProgram)
  const [summary, setSummary] = useState(initialSummary)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [email, setEmail] = useState('')
  const [found, setFound] = useState<{ customer: { id: string; name: string | null; email: string }; balance: number; entries: Entry[] } | null>(null)
  const [delta, setDelta] = useState('')
  const [note, setNote] = useState('')

  const rate = p.spendPerPoint > 0 ? (p.pointValue / p.spendPerPoint) * 100 : 0

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setMsg(null)
    try {
      const r = await fetch('/api/admin/loyalty', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(p) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setMsg({ ok: false, text: d.error ?? tx('Error al guardar') }); return }
      setP(d.program)
      const s = await fetch('/api/admin/loyalty').then((x) => x.json()).catch(() => null)
      if (s?.summary) setSummary(s.summary)
      setMsg({ ok: true, text: tx('Programa guardado. Las reglas nuevas aplican a las compras que se paguen desde ahora.') })
    } finally { setBusy(false) }
  }

  async function lookup(e: React.FormEvent) {
    e.preventDefault()
    setMsg(null); setFound(null)
    const r = await fetch(`/api/admin/loyalty/customer?email=${encodeURIComponent(email.trim())}`)
    const d = await r.json().catch(() => ({}))
    if (!r.ok) { setMsg({ ok: false, text: d.error ?? tx('No encontrado') }); return }
    setFound(d)
  }

  async function adjust(e: React.FormEvent) {
    e.preventDefault()
    if (!found) return
    setBusy(true); setMsg(null)
    try {
      const r = await fetch('/api/admin/loyalty/adjust', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ customerId: found.customer.id, delta: Number(delta), note }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setMsg({ ok: false, text: d.error ?? tx('Error al guardar') }); return }
      setDelta(''); setNote('')
      const again = await fetch(`/api/admin/loyalty/customer?email=${encodeURIComponent(found.customer.email)}`).then((x) => x.json()).catch(() => null)
      if (again?.customer) setFound(again)
      setMsg({ ok: true, text: tx('Ajuste registrado.') })
    } finally { setBusy(false) }
  }

  return (
    <div className="space-y-6">
      {msg && <p role="status" className={`text-sm ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>{msg.text}</p>}

      <form onSubmit={save} className="space-y-4 rounded-2xl bg-white p-6 shadow-sm">
        <div className="flex items-center justify-between gap-4">
          <h2 className="font-semibold text-gray-800"><T>Reglas del programa</T></h2>
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={p.enabled} disabled={!canEdit} onChange={(e) => setP({ ...p, enabled: e.target.checked })} /> <T>Programa activo</T>
          </label>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="block text-xs font-medium text-gray-600"><T>Monto pagado para ganar 1 punto</T>
            <input type="number" min={1} step={1} className={input} disabled={!canEdit} value={p.spendPerPoint} onChange={(e) => setP({ ...p, spendPerPoint: Number(e.target.value) })} />
          </label>
          <label className="block text-xs font-medium text-gray-600"><T>Valor de 1 punto al canjear</T>
            <input type="number" min={1} step={1} className={input} disabled={!canEdit} value={p.pointValue} onChange={(e) => setP({ ...p, pointValue: Number(e.target.value) })} />
          </label>
          <label className="block text-xs font-medium text-gray-600"><T>Mínimo de puntos por canje</T>
            <input type="number" min={1} step={1} className={input} disabled={!canEdit} value={p.minRedeemPoints} onChange={(e) => setP({ ...p, minRedeemPoints: Number(e.target.value) })} />
          </label>
        </div>
        <p className="text-xs text-gray-500">
          {tx('Por cada {a} pagados (sin envío) el cliente gana 1 punto; cada punto vale {b} en saldo a favor. Retorno: {r} %.', { a: formatMoney(p.spendPerPoint), b: formatMoney(p.pointValue), r: rate.toFixed(2) })}
          {' '}<T>Los puntos se suman al aprobarse el pago y se descuentan si el pedido se cancela o reembolsa. El cliente los canjea en Mi cuenta y el saldo se aplica en el checkout.</T>
        </p>
        {canEdit && <button type="submit" disabled={busy} className="rounded-lg bg-brand-primary px-4 py-2 text-sm text-white disabled:opacity-50"><T>Guardar</T></button>}
      </form>

      {summary && (
        <section className="grid gap-3 sm:grid-cols-4">
          {[
            [tx('Puntos emitidos'), summary.issued.toLocaleString()],
            [tx('Puntos canjeados'), summary.redeemed.toLocaleString()],
            [tx('Puntos vigentes'), summary.outstanding.toLocaleString()],
            [tx('Saldo potencial por canjear'), formatMoney(summary.liability)],
          ].map(([k, v]) => (
            <div key={k} className="rounded-2xl bg-white p-4 shadow-sm">
              <p className="text-xs text-gray-500">{k}</p>
              <p className="mt-1 text-xl font-semibold text-gray-800">{v}</p>
            </div>
          ))}
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl bg-white p-6 shadow-sm">
          <h2 className="mb-3 font-semibold text-gray-800"><T>Clientes con más puntos</T></h2>
          {!summary?.top.length ? <p className="text-sm text-gray-500"><T>Aún no hay puntos emitidos.</T></p> : (
            <ul className="divide-y divide-gray-100 text-sm">
              {summary.top.map((c) => (
                <li key={c.customerId} className="flex items-center justify-between gap-2 py-2">
                  <button type="button" className="truncate text-left text-gray-700 hover:underline" onClick={() => { setEmail(c.email ?? ''); }}>{c.name || c.email || c.customerId}</button>
                  <span className="tabular-nums text-gray-800">{c.balance.toLocaleString()}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-4 rounded-2xl bg-white p-6 shadow-sm">
          <h2 className="font-semibold text-gray-800"><T>Puntos de un cliente</T></h2>
          <form onSubmit={lookup} className="flex gap-2">
            <label htmlFor="loy-email" className="sr-only"><T>Correo del cliente</T></label>
            <input id="loy-email" type="email" className={input} placeholder="cliente@correo.com" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <button type="submit" className="rounded-lg border border-gray-300 px-3 py-2 text-sm"><T>Buscar</T></button>
          </form>
          {found && (
            <div className="space-y-3">
              <p className="text-sm text-gray-700">{found.customer.name || found.customer.email} · <strong>{found.balance.toLocaleString()}</strong> <T>puntos</T></p>
              {canEdit && (
                <form onSubmit={adjust} className="grid gap-2 sm:grid-cols-[8rem_1fr_auto]">
                  <label className="sr-only" htmlFor="loy-delta"><T>Puntos (+/−)</T></label>
                  <input id="loy-delta" type="number" step={1} className={input} placeholder="+50 / -20" value={delta} onChange={(e) => setDelta(e.target.value)} required />
                  <label className="sr-only" htmlFor="loy-note"><T>Motivo del ajuste</T></label>
                  <input id="loy-note" className={input} placeholder={tx('Motivo del ajuste')} value={note} onChange={(e) => setNote(e.target.value)} required minLength={3} />
                  <button type="submit" disabled={busy} className="rounded-lg bg-brand-primary px-3 py-2 text-sm text-white disabled:opacity-50"><T>Ajustar</T></button>
                </form>
              )}
              <ul className="max-h-72 divide-y divide-gray-100 overflow-y-auto text-xs">
                {found.entries.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-2 py-1.5">
                    <span className="text-gray-600">{formatDate(e.created_at)} · {tx(REASON[e.reason])}{e.note ? ` · ${e.note}` : ''}</span>
                    <span className={`tabular-nums ${e.delta > 0 ? 'text-green-700' : 'text-red-700'}`}>{e.delta > 0 ? '+' : ''}{e.delta.toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
