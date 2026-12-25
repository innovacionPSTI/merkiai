'use client'
/** E25 · HU-511 · Trazabilidad: buscar un serial o lote (garantías) y lotes por vencer. */
import { useEffect, useState } from 'react'
import { T, useTx } from '@merkiai/ui'

interface Hit { kind: 'serial' | 'lot'; code: string; variantId: number; productName: string | null; orderNumber: string | null; orderDate: string | null; customerName: string | null; expiresOn: string | null; qty: number; status?: string | null; location?: string | null }
interface Lot { lotCode: string; variantId: number; productName: string | null; expiresOn: string; location: string | null; receivedQty: number }

const input = 'rounded-lg border border-gray-200 px-3 py-2 text-sm'
const today = () => new Date().toISOString().slice(0, 10)

export default function PosTrace() {
  const tx = useTx()
  const [code, setCode] = useState('')
  const [hits, setHits] = useState<Hit[] | null>(null)
  const [days, setDays] = useState(30)
  const [lots, setLots] = useState<Lot[] | null>(null)
  const [error, setError] = useState('')
  const STATUS: Record<string, string> = { in_stock: tx('En inventario'), sold: tx('Vendido'), returned: tx('Devuelto'), received: tx('Recibido') }
  const search = async () => {
    setError('')
    const r = await fetch(`/api/admin/pos/trace?code=${encodeURIComponent(code.trim())}`)
    const d = await r.json().catch(() => ({}))
    if (!r.ok) { setError(d.error ?? tx('No se pudo consultar la trazabilidad.')); setHits(null) } else setHits(d.hits)
  }
  useEffect(() => {
    void fetch(`/api/admin/pos/trace?expiring=${days}`).then((r) => r.json().then((d) => ({ ok: r.ok, d }))).then(({ ok, d }) => { if (ok) setLots(d.lots); else { setLots([]); setError(d.error ?? '') } }).catch(() => setLots([]))
  }, [days])
  return (
    <section className="space-y-4">
      <div className="rounded-2xl bg-white p-4 shadow-sm space-y-3">
        <h2 className="font-semibold text-gray-800"><T>Buscar serial o lote</T></h2>
        <div className="flex flex-wrap gap-2">
          <input className={`${input} flex-1`} aria-label={tx('Serial o lote')} placeholder={tx('Serial o lote')} value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void search() }} />
          <button type="button" className="rounded-lg bg-brand-primary px-4 py-2 text-sm text-white" onClick={() => void search()}><T>Buscar</T></button>
        </div>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        {hits && !hits.length && <p className="text-sm text-gray-500"><T>No hay registros con ese código.</T></p>}
        {hits && hits.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
            <thead className="text-left text-xs text-gray-500"><tr><th className="p-2"><T>Tipo</T></th><th className="p-2"><T>Producto</T></th><th className="p-2"><T>Pedido</T></th><th className="p-2"><T>Cliente</T></th><th className="p-2"><T>Fecha</T></th><th className="p-2"><T>Vence</T></th><th className="p-2"><T>Estado</T></th></tr></thead>
            <tbody>{hits.map((h, i) => (
              <tr key={i} className="border-t border-gray-100">
                <td className="p-2">{h.kind === 'serial' ? tx('Serial') : tx('Lote')} {h.code}</td>
                <td className="p-2">{h.productName ?? `#${h.variantId}`}</td>
                <td className="p-2">{h.orderNumber ?? '—'}</td>
                <td className="p-2">{h.customerName ?? '—'}</td>
                <td className="p-2">{h.orderDate ? new Date(h.orderDate).toLocaleDateString() : '—'}</td>
                <td className={`p-2 ${h.expiresOn && h.expiresOn < today() ? 'text-red-600' : ''}`}>{h.expiresOn ?? '—'}</td>
                <td className="p-2">{h.status ? `${STATUS[h.status] ?? h.status}${h.location ? ` · ${h.location}` : ''}` : tx('Vendido')}</td>
              </tr>
            ))}</tbody>
          </table>
          </div>
        )}
      </div>
      <div className="rounded-2xl bg-white p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <h2 className="font-semibold text-gray-800 flex-1"><T>Lotes vencidos o por vencer</T></h2>
          <label className="text-xs text-gray-600"><T>Próximos días</T>
            <select className={`${input} ml-2`} value={days} onChange={(e) => setDays(Number(e.target.value))}>{[7, 15, 30, 60, 90].map((n) => <option key={n} value={n}>{n}</option>)}</select>
          </label>
        </div>
        {lots && !lots.length && <p className="text-sm text-gray-500"><T>No hay lotes por vencer.</T></p>}
        {lots && lots.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
            <thead className="text-left text-xs text-gray-500"><tr><th className="p-2"><T>Lote</T></th><th className="p-2"><T>Producto</T></th><th className="p-2"><T>Sede</T></th><th className="p-2"><T>Recibido</T></th><th className="p-2"><T>Vence</T></th></tr></thead>
            <tbody>{lots.map((l, i) => (
              <tr key={i} className="border-t border-gray-100">
                <td className="p-2">{l.lotCode}</td><td className="p-2">{l.productName ?? `#${l.variantId}`}</td><td className="p-2">{l.location ?? '—'}</td><td className="p-2">{l.receivedQty}</td>
                <td className={`p-2 ${l.expiresOn < today() ? 'font-semibold text-red-600' : 'text-amber-700'}`}>{l.expiresOn}{l.expiresOn < today() ? ` · ${tx('vencido')}` : ''}</td>
              </tr>
            ))}</tbody>
          </table>
          </div>
        )}
      </div>
    </section>
  )
}
