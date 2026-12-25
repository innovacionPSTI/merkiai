'use client'
/** HU-142 · Panel de patrones de compra + resumen con IA (opcional). */
import { useEffect, useState } from 'react'
import { Icon, T, useTx } from '@merkiai/ui'
import type { PurchasePatterns } from '@merkiai/database'

const WEEKDAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
const pct = (n: number) => `${Math.round(n * 100)}%`

export default function PatronesClient({ aiEnabled }: { aiEnabled: boolean }) {
  const tx = useTx()
  const [days, setDays] = useState(90)
  const [data, setData] = useState<PurchasePatterns | null>(null)
  const [loading, setLoading] = useState(true)
  const [summary, setSummary] = useState<{ headline: string; findings: string[]; actions: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setLoading(true); setSummary(null)
    fetch(`/api/admin/reports/patterns?days=${days}`).then((r) => r.json()).then(setData).catch(() => setData(null)).finally(() => setLoading(false))
  }, [days])

  async function summarize() {
    setBusy(true); setError('')
    try {
      const r = await fetch('/api/admin/ai/insights', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ days }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok || !d.summary) { setError(d.error ?? tx('No se pudo generar la sugerencia. Intenta de nuevo.')); return }
      setSummary(d.summary)
    } finally { setBusy(false) }
  }

  const maxDay = Math.max(1, ...(data?.byWeekday ?? [1]))
  const maxHour = Math.max(1, ...(data?.byHour ?? [1]))

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="pat-days" className="text-sm text-slate-600"><T>Período</T></label>
        <select id="pat-days" value={days} onChange={(e) => setDays(Number(e.target.value))} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">
          {[30, 90, 180, 365].map((d) => <option key={d} value={d}>{tx('Últimos {d} días', { d })}</option>)}
        </select>
        <a href={`/api/admin/reports/patterns?days=${days}&format=csv`} className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"><Icon name="external" size={14} /> <T>Exportar CSV</T></a>
        {aiEnabled && (
          <button type="button" onClick={summarize} disabled={busy || loading} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50">
            <Icon name="sparkles" size={14} /> {busy ? tx('Generando...') : tx('Resumen con IA')}
          </button>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {summary && (
        <section className="rounded-2xl border border-indigo-100 bg-indigo-50/40 p-4" aria-live="polite">
          <p className="text-[11px] uppercase tracking-wide text-indigo-500"><T>Resumen generado con IA a partir de estas cifras — verifícalo antes de decidir</T></p>
          <h2 className="mt-1 font-semibold text-slate-800">{summary.headline}</h2>
          <div className="mt-2 grid gap-4 sm:grid-cols-2">
            <div><h3 className="text-xs font-semibold text-slate-500"><T>Hallazgos</T></h3><ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-700">{summary.findings.map((f, i) => <li key={i}>{f}</li>)}</ul></div>
            <div><h3 className="text-xs font-semibold text-slate-500"><T>Acciones sugeridas</T></h3><ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-700">{summary.actions.map((f, i) => <li key={i}>{f}</li>)}</ul></div>
          </div>
        </section>
      )}
      {loading ? <p className="text-sm text-slate-500"><T>Cargando…</T></p> : !data ? <p className="text-sm text-slate-500"><T>No se pudieron cargar los datos.</T></p> : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Stat label={tx('Pedidos pagados')} value={String(data.orders)} />
            <Stat label={tx('Sesiones con carrito')} value={String(data.cartSessions)} />
            <Stat label={tx('Abandono de carrito')} value={pct(data.abandonmentRate)} hint={tx('Sesiones que agregaron al carrito y no compraron (solo visitantes que aceptaron analítica).')} />
          </div>
          <section className="rounded-2xl bg-white p-5 shadow-sm">
            <h2 className="mb-3 font-semibold text-slate-800"><T>Productos que se compran juntos</T></h2>
            {data.coPurchases.length === 0 ? <p className="text-sm text-slate-500"><T>Aún no hay pares que se repitan en al menos 2 pedidos.</T></p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-slate-500"><th className="py-1"><T>Producto</T></th><th><T>Se compra con</T></th><th className="text-right"><T>Pedidos</T></th><th className="text-right" title={tx('Del total de pedidos con el primero, cuántos llevan también el segundo')}><T>Confianza</T></th><th className="text-right" title={tx('Más de 1 = se compran juntos más de lo esperado por azar')}>Lift</th></tr></thead>
                <tbody>{data.coPurchases.map((c) => <tr key={`${c.a}-${c.b}`} className="border-t border-slate-100"><td className="py-1.5">{c.nameA}</td><td>{c.nameB}</td><td className="text-right tabular-nums">{c.orders}</td><td className="text-right tabular-nums">{pct(c.confidenceAB)}</td><td className="text-right tabular-nums">{c.lift}</td></tr>)}</tbody>
              </table>
              </div>
            )}
          </section>
          <section className="rounded-2xl bg-white p-5 shadow-sm">
            <h2 className="mb-3 font-semibold text-slate-800"><T>Embudo por producto</T></h2>
            {data.funnel.length === 0 ? <p className="text-sm text-slate-500"><T>Sin eventos de navegación en el período (requiere visitantes que acepten analítica).</T></p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-slate-500"><th className="py-1"><T>Producto</T></th><th className="text-right"><T>Vistas</T></th><th className="text-right"><T>Al carrito</T></th><th className="text-right"><T>Compras</T></th><th className="text-right"><T>Vista → carrito</T></th><th className="text-right"><T>Carrito → compra</T></th></tr></thead>
                <tbody>{data.funnel.map((f) => <tr key={f.productId} className="border-t border-slate-100"><td className="py-1.5">{f.name}</td><td className="text-right tabular-nums">{f.views}</td><td className="text-right tabular-nums">{f.carts}</td><td className="text-right tabular-nums">{f.purchases}</td><td className="text-right tabular-nums">{pct(f.viewToCart)}</td><td className="text-right tabular-nums">{pct(f.cartToPurchase)}</td></tr>)}</tbody>
              </table>
              </div>
            )}
          </section>
          {data.recLift && (data.recLift.personal.sessions + data.recLift.popular.sessions) > 0 && (
            <section className="rounded-2xl bg-white p-5 shadow-sm">
              <h2 className="mb-1 font-semibold text-slate-800"><T>Recomendaciones: prueba A/B</T></h2>
              <p className="mb-3 text-xs text-slate-500"><T>La mitad de los visitantes ve recomendaciones personalizadas y la otra mitad solo las populares. Se compara cuántas sesiones con clic en una recomendación terminaron comprando.</T></p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Stat label={tx('Personalizadas: {c} de {s} sesiones compraron', { c: data.recLift.personal.converted, s: data.recLift.personal.sessions })} value={pct(data.recLift.personal.rate)} />
                <Stat label={tx('Populares (control): {c} de {s} sesiones compraron', { c: data.recLift.popular.converted, s: data.recLift.popular.sessions })} value={pct(data.recLift.popular.rate)} />
              </div>
            </section>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="rounded-2xl bg-white p-5 shadow-sm">
              <h2 className="mb-3 font-semibold text-slate-800"><T>Pedidos por día de la semana</T></h2>
              <ul className="space-y-1.5">{data.byWeekday.map((n, i) => (
                <li key={i} className="flex items-center gap-2 text-xs"><span className="w-8 text-slate-500">{tx(WEEKDAYS[i])}</span><span className="h-3 rounded bg-indigo-400" style={{ width: `${(n / maxDay) * 100}%`, minWidth: n ? 4 : 0 }} /><span className="tabular-nums text-slate-600">{n}</span></li>
              ))}</ul>
            </section>
            <section className="rounded-2xl bg-white p-5 shadow-sm">
              <h2 className="mb-3 font-semibold text-slate-800"><T>Pedidos por hora (UTC)</T></h2>
              <div className="flex h-32 items-end gap-0.5" role="img" aria-label={tx('Pedidos por hora (UTC)')}>
                {data.byHour.map((n, h) => <span key={h} title={`${h}:00 · ${n}`} className="flex-1 rounded-t bg-indigo-300" style={{ height: `${(n / maxHour) * 100}%` }} />)}
              </div>
              <div className="mt-1 flex justify-between text-[10px] text-slate-400"><span>0</span><span>6</span><span>12</span><span>18</span><span>23</span></div>
            </section>
          </div>
        </>
      )}
    </div>
  )
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl bg-white p-4 shadow-sm" title={hint}>
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-800">{value}</div>
    </div>
  )
}
