'use client'

import { useCallback, useEffect, useState } from 'react'
import { formatMoney } from '@merkiai/i18n'
import { T } from '@merkiai/ui'
import { useTx } from '@merkiai/ui'

interface SalesReport {
  from: string; to: string; currency: string; currencies: string[]; revenue: number; orders: number; avgTicket: number; tax?: number; taxBreakdown?: Array<{ name: string; rate: number; base: number; tax: number }>
  byDay: { date: string; revenue: number; orders: number }[]
  topProducts: { product_id: number; name: string; qty: number; revenue: number }[]
}

function isoDaysAgo(n: number): string {
  const d = new Date()
  d.setDate(d.getDate() - n)
  return d.toISOString().slice(0, 10)
}

export default function ReportesClient() {
  const tx = useTx()
  const [from, setFrom] = useState(isoDaysAgo(29))
  const [to, setTo] = useState(isoDaysAgo(0))
  const [report, setReport] = useState<SalesReport | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  // HU-467 AC-5 · moneda del reporte (nunca se suman montos de monedas distintas).
  const [currency, setCurrency] = useState<string | null>(null)
  // E25 · HU-487 · canal: todos, tienda en línea o punto de venta.
  const [channel, setChannel] = useState<'' | 'web' | 'pos'>('')
  const COP = { format: (n: number) => formatMoney(n, { currency: report?.currency ?? currency ?? 'COP' }) }

  const load = useCallback(async (cur: string | null = currency) => {
    setLoading(true); setError('')
    try {
      const res = await fetch(`/api/admin/reports/sales?from=${from}&to=${to}${cur ? `&currency=${cur}` : ''}${channel ? `&channel=${channel}` : ''}`)
      const data = await res.json()
      if (!res.ok) { setError(data.error ?? 'No se pudo cargar el reporte'); setReport(null); return }
      setReport(data)
    } catch {
      setError(tx("No se pudo cargar el reporte")); setReport(null)
    } finally { setLoading(false) }
  }, [from, to, currency, channel])

  useEffect(() => { load() }, []) // carga inicial (últimos 30 días)

  function exportCsv() {
    window.location.href = `/api/admin/reports/sales?from=${from}&to=${to}&format=csv${report ? `&currency=${report.currency}` : ''}${channel ? `&channel=${channel}` : ''}`
  }

  const Metric = ({ label, value }: { label: string; value: string }) => (
    <div className="bg-white rounded-2xl p-5 shadow-sm">
      <p className="font-brand text-xs text-brand-primary/50 mb-1">{label}</p>
      <p className="font-display text-brand-primary text-2xl">{value}</p>
    </div>
  )

  return (
    <div className="space-y-6">
      {/* Rango + acciones */}
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label className="font-brand text-xs text-brand-primary/50 block mb-1"><T>Desde</T></label>
          <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)}
            className="border border-gray-200 rounded-xl px-3 py-2 font-brand text-sm text-brand-primary focus:outline-none focus:border-brand-primary" />
        </div>
        <div>
          <label className="font-brand text-xs text-brand-primary/50 block mb-1"><T>Hasta</T></label>
          <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)}
            className="border border-gray-200 rounded-xl px-3 py-2 font-brand text-sm text-brand-primary focus:outline-none focus:border-brand-primary" />
        </div>
        <div>
          <label className="font-brand text-xs text-brand-primary/50 block mb-1"><T>Canal</T></label>
          <select value={channel} onChange={(e) => setChannel(e.target.value as '' | 'web' | 'pos')}
            className="border border-gray-200 rounded-xl px-3 py-2 font-brand text-sm text-brand-primary focus:outline-none focus:border-brand-primary">
            <option value="">{tx('Todos')}</option>
            <option value="web">{tx('Tienda en línea')}</option>
            <option value="pos">{tx('Punto de venta')}</option>
          </select>
        </div>
        {report && report.currencies.length > 1 && (
          <div>
            <label className="font-brand text-xs text-brand-primary/50 block mb-1"><T>Moneda</T></label>
            <select value={report.currency} onChange={(e) => { setCurrency(e.target.value); load(e.target.value) }}
              className="border border-gray-200 rounded-xl px-3 py-2 font-brand text-sm text-brand-primary focus:outline-none focus:border-brand-primary">
              {report.currencies.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        )}
        <button onClick={() => load()} disabled={loading}
          className="font-brand text-sm bg-brand-primary text-brand-cream rounded-full px-5 py-2.5 hover:bg-brand-dark transition-colors disabled:opacity-50">
          {loading ? tx("Cargando…") : tx("Aplicar")}
        </button>
        <button onClick={exportCsv} disabled={!report || report.orders === 0}
          className="font-brand text-sm border border-brand-primary text-brand-primary rounded-full px-5 py-2.5 hover:bg-brand-primary hover:text-brand-cream transition-colors disabled:opacity-40">
          <T>Exportar CSV</T>
        </button>
      </div>

      {error && <p className="font-brand text-sm text-amber-600">{error}</p>}

      {report && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Metric label={tx("Ingresos")} value={COP.format(report.revenue)} />
            <Metric label={tx("Pedidos")} value={String(report.orders)} />
            <Metric label={tx("Ticket promedio")} value={COP.format(report.avgTicket)} />
            <Metric label={tx("Días con ventas")} value={String(report.byDay.length)} />
          </div>

          {(report.tax ?? 0) > 0 && (
            <div className="bg-white rounded-2xl p-5 shadow-sm">
              <h2 className="font-brand font-semibold text-brand-primary mb-2"><T>Impuestos recaudados</T>: {COP.format(report.tax ?? 0)}</h2>
              {!!report.taxBreakdown?.length && (
                <ul className="font-brand text-sm text-brand-primary/80 space-y-1">
                  {report.taxBreakdown.map((b) => (
                    <li key={`${b.name}-${b.rate}`} className="flex justify-between"><span>{b.name} {b.rate} % · {tx('base')} {COP.format(b.base)}</span><span>{COP.format(b.tax)}</span></li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="bg-white rounded-2xl p-5 shadow-sm">
            <h2 className="font-display text-brand-primary text-lg mb-3"><T>Top productos del período</T></h2>
            {report.topProducts.length === 0 ? (
              <p className="font-brand text-sm text-brand-primary/40"><T>Sin ventas en el rango seleccionado.</T></p>
            ) : (
              <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] font-brand text-sm">
                <thead>
                  <tr className="text-brand-primary/50 text-left border-b border-brand-primary/10">
                    <th className="py-2"><T>Producto</T></th><th className="py-2 text-right"><T>Unidades</T></th><th className="py-2 text-right"><T>Ingresos</T></th>
                  </tr>
                </thead>
                <tbody>
                  {report.topProducts.map((p) => (
                    <tr key={p.product_id} className="border-b border-brand-primary/5 last:border-0">
                      <td className="py-2 text-brand-primary">{p.name}</td>
                      <td className="py-2 text-right text-brand-primary/70">{p.qty}</td>
                      <td className="py-2 text-right text-brand-primary font-medium">{COP.format(p.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
