'use client'
/**
 * HU-107b · Reembolsos del pedido: disponible, historial y nuevo reembolso por
 * pasarela (si la soporta), saldo a favor o manual. Los pendientes se pueden
 * reintentar (pasarela), confirmar (manual) o descartar.
 */
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { T, useTx } from '@merkiai/ui'
import { formatMoney, formatDate } from '@merkiai/i18n'

type Method = 'gateway' | 'store_credit' | 'manual'
interface Refund { id: number; amount: number; method: Method; status: 'pending' | 'succeeded' | 'failed'; provider: string | null; provider_ref: string | null; reason: string | null; error: string | null; created_at: string; created_by: string | null }
interface Data { refunds: Refund[]; available: number; methods: Method[]; currency: string; paymentStatus: string | null }

const METHOD: Record<Method, string> = { gateway: 'Por la pasarela', store_credit: 'Saldo a favor', manual: 'Manual (fuera de la plataforma)' }
const STATUS: Record<Refund['status'], { label: string; cls: string }> = {
  pending: { label: 'Pendiente', cls: 'bg-amber-100 text-amber-700' },
  succeeded: { label: 'Reembolsado', cls: 'bg-green-100 text-green-700' },
  failed: { label: 'Fallido', cls: 'bg-red-100 text-red-700' },
}
const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g, '')
const input = 'w-full rounded-xl border border-brand-primary/20 px-3 py-2 font-brand text-sm'

export default function RefundsPanel({ orderId, returns }: { orderId: number; returns: Array<{ id: number; status: string; reason: string | null }> }) {
  const tx = useTx()
  const router = useRouter()
  const [d, setD] = useState<Data | null>(null)
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ amount: '', method: '' as Method | '', reason: '', note: '', returnId: '' })
  const [key, setKey] = useState(newKey)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const load = () => fetch(`/api/admin/orders/${orderId}/refunds`).then((r) => (r.ok ? r.json() : null)).then((x) => x && setD(x))
  useEffect(() => { void load() }, [orderId])
  if (!d) return null
  const money = (n: number) => formatMoney(n, { currency: d.currency })
  const canRefund = d.paymentStatus === 'approved' && d.available > 0
  if (!d.refunds.length && !canRefund) return null

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setMsg(null)
    try {
      const r = await fetch(`/api/admin/orders/${orderId}/refunds`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...form, amount: Number(form.amount), method: form.method || d!.methods[0], key }) })
      const x = await r.json().catch(() => ({}))
      if (!r.ok) { setMsg({ ok: false, text: x.error ?? tx('Error al guardar') }); return }
      const text = x.status === 'succeeded' ? tx('Reembolso realizado.') : x.status === 'failed' ? tx('La pasarela rechazó el reembolso; revisa el detalle.') : tx('Reembolso registrado como pendiente.')
      setMsg({ ok: x.status !== 'failed', text })
      setOpen(false); setKey(newKey()); setForm({ amount: '', method: '', reason: '', note: '', returnId: '' })
      await load(); router.refresh()
    } finally { setBusy(false) }
  }

  async function act(id: number, action: 'retry' | 'mark_done' | 'mark_failed') {
    let note = ''
    if (action === 'mark_failed') { note = window.prompt(tx('¿Por qué se descarta este reembolso?')) ?? ''; if (!note.trim()) return }
    setBusy(true); setMsg(null)
    try {
      const r = await fetch(`/api/admin/refunds/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, note }) })
      const x = await r.json().catch(() => ({}))
      setMsg(r.ok ? { ok: true, text: tx('Reembolso actualizado.') } : { ok: false, text: x.error ?? tx('Error al guardar') })
      await load(); router.refresh()
    } finally { setBusy(false) }
  }

  return (
    <section className="rounded-2xl bg-white p-5 shadow-sm space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-brand font-semibold text-brand-primary"><T>Reembolsos</T></h2>
        {canRefund && !open && <button type="button" onClick={() => { setOpen(true); setForm((f) => ({ ...f, amount: String(d.available), method: d.methods[0] })) }} className="rounded-full border border-brand-primary/30 px-3 py-1 font-brand text-xs text-brand-primary"><T>Reembolsar</T></button>}
      </div>
      <p className="font-brand text-xs text-brand-primary/60">{tx('Disponible para reembolsar: {a}', { a: money(d.available) })}</p>
      {msg && <p role="status" className={`font-brand text-sm ${msg.ok ? 'text-green-700' : 'text-red-600'}`}>{msg.text}</p>}

      {open && (
        <form onSubmit={submit} className="space-y-2 rounded-xl border border-dashed border-brand-primary/20 p-3">
          <label className="block font-brand text-xs text-brand-primary/70"><T>Monto</T>
            <input type="number" min={0.01} max={d.available} step="0.01" required className={input} value={form.amount} onChange={(e) => { setForm({ ...form, amount: e.target.value }); setKey(newKey()) }} />
          </label>
          <label className="block font-brand text-xs text-brand-primary/70"><T>Método</T>
            <select className={input} value={form.method} onChange={(e) => { setForm({ ...form, method: e.target.value as Method }); setKey(newKey()) }}>
              {d.methods.map((m) => <option key={m} value={m}>{tx(METHOD[m])}</option>)}
            </select>
          </label>
          {returns.length > 0 && (
            <label className="block font-brand text-xs text-brand-primary/70"><T>Devolución asociada (opcional)</T>
              <select className={input} value={form.returnId} onChange={(e) => setForm({ ...form, returnId: e.target.value })}>
                <option value="">—</option>
                {returns.map((r) => <option key={r.id} value={r.id}>#{r.id} · {r.reason ?? ''}</option>)}
              </select>
            </label>
          )}
          <label className="block font-brand text-xs text-brand-primary/70"><T>Motivo</T>
            <input className={input} required minLength={3} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder={tx('Ej.: producto defectuoso')} />
          </label>
          <label className="block font-brand text-xs text-brand-primary/70"><T>Nota interna (opcional)</T>
            <input className={input} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </label>
          {form.method === 'manual' && <p className="font-brand text-[11px] text-brand-primary/50"><T>Queda pendiente hasta que confirmes que devolviste el dinero por fuera de la plataforma.</T></p>}
          {form.method === 'store_credit' && <p className="font-brand text-[11px] text-brand-primary/50"><T>El cliente podrá usar el saldo en su próxima compra.</T></p>}
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className="rounded-full bg-brand-primary px-4 py-1.5 font-brand text-sm text-white disabled:opacity-60">{busy ? tx('Procesando…') : tx('Confirmar reembolso')}</button>
            <button type="button" onClick={() => setOpen(false)} className="rounded-full border border-brand-primary/30 px-4 py-1.5 font-brand text-sm text-brand-primary"><T>Cancelar</T></button>
          </div>
        </form>
      )}

      {d.refunds.length > 0 && (
        <ul className="divide-y divide-brand-primary/10">
          {d.refunds.map((r) => (
            <li key={r.id} className="py-2 font-brand text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-brand-primary">{money(r.amount)} · {tx(METHOD[r.method])}</span>
                <span className={`rounded-full px-2 py-0.5 text-[11px] ${STATUS[r.status].cls}`}>{tx(STATUS[r.status].label)}</span>
              </div>
              <p className="text-xs text-brand-primary/50">{formatDate(r.created_at)}{r.reason ? ` · ${r.reason}` : ''}{r.provider_ref ? ` · ${r.provider_ref}` : ''}{r.error ? ` · ${r.error}` : ''}</p>
              {r.status === 'pending' && (
                <div className="mt-1 flex gap-2">
                  {r.method === 'gateway' && <button type="button" disabled={busy} onClick={() => void act(r.id, 'retry')} className="text-xs underline text-brand-primary"><T>Reintentar</T></button>}
                  <button type="button" disabled={busy} onClick={() => void act(r.id, 'mark_done')} className="text-xs underline text-brand-primary"><T>Confirmar como reembolsado</T></button>
                  <button type="button" disabled={busy} onClick={() => void act(r.id, 'mark_failed')} className="text-xs underline text-red-700"><T>Descartar</T></button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
