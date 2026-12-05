'use client'
/**
 * HU-145 · Riesgo del pedido: puntaje, motivos y decisión del operador.
 * Solo señala: nunca cancela. «Retener» avisa que no se debe despachar aún.
 */
import { useState } from 'react'
import { T, useTx } from '@merkiai/ui'

interface Risk { score: number; level: 'low' | 'medium' | 'high'; signals: Array<{ rule: string; weight: number; detail: string }>; review_status: 'none' | 'pending' | 'legit' | 'hold'; reviewed_by: string | null; reviewed_at: string | null }

export default function OrderRiskPanel({ orderId, initial }: { orderId: number; initial: Risk | null }) {
  const tx = useTx()
  const [risk, setRisk] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  if (!risk) return null

  async function decide(decision: 'legit' | 'hold' | 'pending') {
    setBusy(true); setMsg('')
    const r = await fetch(`/api/admin/orders/${orderId}/risk`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision }) })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) { setMsg(d.error ?? tx('Error al guardar')); return }
    setRisk({ ...risk!, review_status: decision })
  }

  const tone = risk.review_status === 'hold' ? 'border-red-300 bg-red-50' : risk.level === 'high' ? 'border-red-200 bg-red-50/50' : risk.level === 'medium' ? 'border-amber-200 bg-amber-50/50' : 'border-gray-100 bg-white'
  const levelLabel = risk.level === 'high' ? tx('Riesgo alto') : risk.level === 'medium' ? tx('Riesgo medio') : tx('Riesgo bajo')
  return (
    <section className={`rounded-2xl border p-5 shadow-sm ${tone}`} aria-live="polite">
      <div className="flex items-center justify-between">
        <h2 className="font-brand font-semibold text-brand-primary"><T>Riesgo de fraude</T></h2>
        <span className="font-brand text-sm font-semibold tabular-nums text-brand-primary">{levelLabel} · {risk.score}/100</span>
      </div>
      {risk.review_status === 'hold' && <p className="mt-2 rounded-lg bg-red-600 px-3 py-2 font-brand text-xs text-white"><T>Pedido retenido: no lo despaches hasta verificarlo.</T></p>}
      {risk.signals.length > 0 ? (
        <ul className="mt-2 list-disc space-y-0.5 pl-5 font-brand text-sm text-brand-primary/80">{risk.signals.map((s) => <li key={s.rule}>{s.detail}</li>)}</ul>
      ) : <p className="mt-2 font-brand text-sm text-brand-primary/60"><T>Sin señales de riesgo.</T></p>}
      {risk.level !== 'low' && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" disabled={busy || risk.review_status === 'legit'} onClick={() => decide('legit')} className="rounded-lg border border-green-300 px-3 py-1.5 font-brand text-xs text-green-700 disabled:opacity-50"><T>Marcar como legítimo</T></button>
          {risk.review_status === 'hold'
            ? <button type="button" disabled={busy} onClick={() => decide('pending')} className="rounded-lg border border-gray-300 px-3 py-1.5 font-brand text-xs text-gray-700 disabled:opacity-50"><T>Quitar retención</T></button>
            : <button type="button" disabled={busy} onClick={() => decide('hold')} className="rounded-lg border border-red-300 px-3 py-1.5 font-brand text-xs text-red-700 disabled:opacity-50"><T>Retener para verificar</T></button>}
        </div>
      )}
      {risk.review_status === 'legit' && <p className="mt-2 font-brand text-xs text-green-700"><T>Revisado y marcado como legítimo.</T></p>}
      <p className="mt-2 font-brand text-[11px] text-brand-primary/40"><T>La señal es orientativa y nunca cancela el pedido. Cada decisión queda en la auditoría.</T></p>
      {msg && <p role="alert" className="mt-1 font-brand text-xs text-red-600">{msg}</p>}
    </section>
  )
}
