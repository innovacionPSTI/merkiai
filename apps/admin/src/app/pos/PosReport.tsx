'use client'
/** E25 · HU-487 · Reporte del POS: ventas por día y medio de pago, por caja y por asesor; exporta CSV. */
import { useEffect, useState } from 'react'
import { T, useTx } from '@merkiai/ui'
import { formatMoney } from '@merkiai/i18n'

interface Report {
  totals: { sales: number; tickets: number; avgTicket: number; returns: number; refunded: number }
  byDayMethod: Array<{ date: string; method: string; amount: number; tickets: number }>
  byMethod: Array<{ method: string; label: string; amount: number }>
  byDevice: Array<{ deviceId: number; name: string; sales: number; tickets: number }>
  bySalesperson: Array<{ operatorId: number; name: string; sales: number; tickets: number }>
}

const iso = (d: Date) => d.toISOString().slice(0, 10)
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d) }
const input = 'rounded-lg border border-gray-200 px-3 py-2 text-sm'

export default function PosReport({ methods }: { methods: Record<string, string> }) {
  const tx = useTx()
  const [from, setFrom] = useState(daysAgo(6))
  const [to, setTo] = useState(daysAgo(0))
  const [r, setR] = useState<Report | null>(null)
  const [error, setError] = useState('')
  const money = (n: number) => formatMoney(n)
  const load = async () => {
    setError('')
    const res = await fetch(`/api/admin/pos/report?from=${from}&to=${to}`)
    const d = await res.json().catch(() => ({}))
    if (!res.ok) { setError(d.error ?? tx('No se pudo cargar el reporte')); setR(null) } else setR(d)
  }
  useEffect(() => { void load() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const days = r ? [...new Set(r.byDayMethod.map((x) => x.date))] : []
  const cols = r ? [...new Set(r.byDayMethod.map((x) => x.method))] : []
  const cell = (d: string, m: string) => r?.byDayMethod.find((x) => x.date === d && x.method === m)?.amount ?? 0
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 rounded-2xl bg-white p-4 shadow-sm">
        <label className="block text-xs text-gray-600"><T>Desde</T><input type="date" className={`${input} block`} value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="block text-xs text-gray-600"><T>Hasta</T><input type="date" className={`${input} block`} value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        <button type="button" onClick={() => void load()} className="rounded-full bg-brand-primary px-4 py-2 text-sm text-white"><T>Consultar</T></button>
        <a href={`/api/admin/pos/report?from=${from}&to=${to}&format=csv`} className="rounded-full border border-gray-300 px-4 py-2 text-sm text-gray-700"><T>Exportar CSV</T></a>
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {r && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[[tx('Ventas'), money(r.totals.sales)], [tx('Tiquetes'), String(r.totals.tickets)], [tx('Ticket promedio'), money(r.totals.avgTicket)], [tx('Devuelto'), `${money(r.totals.refunded)} · ${r.totals.returns}`]].map(([l, v]) => (
              <div key={l} className="rounded-2xl bg-white p-4 shadow-sm"><p className="text-xs text-gray-500">{l}</p><p className="text-xl font-semibold text-gray-800">{v}</p></div>
            ))}
          </div>
          <div className="overflow-x-auto rounded-2xl bg-white p-5 shadow-sm">
            <h2 className="mb-2 font-semibold text-gray-800"><T>Por día y medio de pago</T></h2>
            {!days.length ? <p className="text-sm text-gray-500"><T>Sin ventas en el rango.</T></p> : (
              <table className="w-full text-xs">
                <thead><tr className="text-left text-gray-500"><th className="py-1"><T>Fecha</T></th>{cols.map((m) => <th key={m} className="text-right">{tx(methods[m] ?? m)}</th>)}</tr></thead>
                <tbody>
                  {days.map((d) => <tr key={d} className="border-t border-gray-100"><td className="py-1.5">{d}</td>{cols.map((m) => <td key={m} className="text-right tabular-nums">{money(cell(d, m))}</td>)}</tr>)}
                  <tr className="border-t-2 border-gray-200 font-semibold"><td className="py-1.5"><T>Total</T></td>{cols.map((m) => <td key={m} className="text-right tabular-nums">{money(r.byMethod.find((x) => x.method === m)?.amount ?? 0)}</td>)}</tr>
                </tbody>
              </table>
            )}
            <p className="mt-2 text-xs text-gray-500"><T>El efectivo ya descuenta el cambio entregado. «A crédito», «Crédito por cambio», «Saldo a favor» y «Tarjeta de regalo» no son dinero recibido en caja.</T></p>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            {([[tx('Por caja'), r.byDevice.map((x) => [x.name, x.sales, x.tickets])], [tx('Por asesor'), r.bySalesperson.map((x) => [x.name, x.sales, x.tickets])]] as Array<[string, Array<[string, number, number]>]>).map(([title, rows]) => (
              <div key={title} className="rounded-2xl bg-white p-5 shadow-sm">
                <h2 className="mb-2 font-semibold text-gray-800">{title}</h2>
                <ul className="divide-y divide-gray-100 text-sm">{rows.map(([n, s, c]) => <li key={n} className="flex justify-between py-1.5"><span>{n}</span><span className="tabular-nums">{money(s)} · {c}</span></li>)}</ul>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  )
}
