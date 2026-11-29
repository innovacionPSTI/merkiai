'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { T, useTx } from '@merkiai/ui'

const ROUTING_LABEL: Record<string, string> = {
  default: 'Sede predeterminada',
  auto: 'Elegida automáticamente',
  manual: 'Asignada a mano',
  uncovered: 'Ninguna sede tenía todo el pedido',
}

/** HU-179 · Sede que despacha el pedido (y reasignación mientras no haya guía). */
export default function FulfillmentLocation({ orderId, locations, currentId, routing, locked }: {
  orderId: number
  locations: Array<{ id: number; name: string }>
  currentId: number | null
  routing: string | null
  locked: boolean
}) {
  const tx = useTx()
  const router = useRouter()
  const [value, setValue] = useState<string>(currentId ? String(currentId) : '')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [needsForce, setNeedsForce] = useState(false)
  const current = locations.find((l) => l.id === currentId)

  async function save(force = false) {
    if (!value) return
    setBusy(true); setMsg(null); setNeedsForce(false)
    try {
      const res = await fetch(`/api/admin/orders/${orderId}/fulfillment`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location_id: Number(value), force }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setMsg({ ok: false, text: data.error ?? tx('No se pudo cambiar la sede') })
        if (data.code === 'insufficient') setNeedsForce(true)
        return
      }
      setMsg({ ok: true, text: data.moved ? tx('Sede actualizada; el inventario se movió a la nueva sede.') : tx('Sede actualizada.') })
      router.refresh()
    } finally { setBusy(false) }
  }

  return (
    <div className="bg-white rounded-2xl p-6 shadow-sm space-y-3">
      <h2 className="font-brand font-semibold text-brand-primary"><T>Despacha desde</T></h2>
      <div>
        <p className="font-brand text-sm text-brand-primary">{current?.name ?? tx('Sin asignar (se asigna al aprobar el pago)')}</p>
        {routing && (
          <p className={`font-brand text-xs mt-0.5 ${routing === 'uncovered' ? 'text-amber-700 font-semibold' : 'text-brand-primary/50'}`}>
            {tx(ROUTING_LABEL[routing] ?? routing)}
          </p>
        )}
      </div>
      {locked ? (
        <p className="font-brand text-xs text-brand-primary/50"><T>El pedido ya tiene guía: la sede no se puede cambiar.</T></p>
      ) : locations.length > 1 && (
        <div className="flex items-center gap-2">
          <label htmlFor="ful-loc" className="sr-only"><T>Cambiar sede</T></label>
          <select id="ful-loc" value={value} onChange={(e) => setValue(e.target.value)}
            className="flex-1 rounded-lg border border-gray-200 px-3 py-2 font-brand text-sm text-brand-primary">
            {!currentId && <option value="">{tx('Elegir sede…')}</option>}
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
          <button type="button" onClick={() => save()} disabled={busy || !value || Number(value) === currentId}
            className="rounded-full bg-brand-primary text-brand-cream px-4 py-2 font-brand text-xs disabled:opacity-40">
            {busy ? tx('Guardando…') : tx('Cambiar')}
          </button>
        </div>
      )}
      {needsForce && (
        <button type="button" onClick={() => save(true)} disabled={busy}
          className="font-brand text-xs text-amber-800 underline disabled:opacity-40">
          <T>Asignar igual (la sede quedará con stock negativo)</T>
        </button>
      )}
      {msg && <p role="status" className={`font-brand text-xs ${msg.ok ? 'text-emerald-700' : 'text-red-600'}`}>{msg.text}</p>}
    </div>
  )
}
