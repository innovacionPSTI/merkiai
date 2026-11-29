import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader, T } from '@merkiai/ui'
import { getVitalsSummary, budgetBreaches, VITAL_BUDGET, type RouteVitals, type VitalMetric, type VitalRating } from '@merkiai/database'
import { requireAdminDb } from '@/lib/admin-context'
import { userCanAccess } from '@/lib/roles'
import { getAdminTx } from '@/lib/ui-locale'

export const metadata: Metadata = { title: 'Rendimiento' }
export const dynamic = 'force-dynamic'

const RATING_STYLE: Record<VitalRating | 'insufficient', string> = {
  good: 'bg-emerald-100 text-emerald-800',
  'needs-improvement': 'bg-amber-100 text-amber-800',
  poor: 'bg-red-100 text-red-700',
  insufficient: 'bg-slate-100 text-slate-500',
}
const RATING_LABEL: Record<VitalRating | 'insufficient', string> = {
  good: 'Bueno', 'needs-improvement': 'Mejorable', poor: 'Lento', insufficient: 'Pocos datos',
}
const COLS: VitalMetric[] = ['LCP', 'INP', 'CLS', 'TTFB']
const fmt = (m: VitalMetric, v: number) => (m === 'CLS' ? v.toFixed(2) : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`)

/**
 * HU-155 · Core Web Vitals reales de la tienda: p75 por página (como Google) de
 * los últimos días, con el presupuesto (umbrales) y las páginas más lentas primero.
 */
export default async function RendimientoPage({ searchParams }: { searchParams: Promise<{ dias?: string; disp?: string }> }) {
  const tx = await getAdminTx()
  const { adminUser, db } = await requireAdminDb()
  if (!userCanAccess(adminUser, 'sistema')) redirect('/no-autorizado')
  const sp = await searchParams
  const days = [1, 7, 28].includes(Number(sp.dias)) ? Number(sp.dias) : 7
  const device = sp.disp === 'mobile' || sp.disp === 'desktop' ? sp.disp : undefined
  const { supported, summary, total } = await getVitalsSummary(db, { days, device })
  const breaches = budgetBreaches(summary)
  const link = (p: Record<string, string | undefined>) => {
    const q = new URLSearchParams(Object.entries({ dias: String(days), disp: device, ...p }).filter(([, v]) => v) as [string, string][])
    return `/rendimiento?${q.toString()}`
  }
  const pill = (active: boolean) => `rounded-full px-3 py-1 font-brand text-xs border ${active ? 'bg-brand-primary text-brand-cream border-brand-primary' : 'border-gray-200 text-brand-primary/60'}`

  return (
    <div className="space-y-6">
      <PageHeader
        title={tx('Rendimiento de la tienda')}
        description={tx('Velocidad real que perciben tus clientes (Core Web Vitals), por página. Las más lentas primero.')}
      />

      <div className="flex flex-wrap items-center gap-2">
        {[1, 7, 28].map((d) => <a key={d} href={link({ dias: String(d) })} className={pill(days === d)}>{tx('{n} día(s)', { n: d })}</a>)}
        <span className="mx-2 h-4 w-px bg-gray-200" />
        <a href={link({ disp: undefined })} className={pill(!device)}><T>Todos</T></a>
        <a href={link({ disp: 'mobile' })} className={pill(device === 'mobile')}><T>Móvil</T></a>
        <a href={link({ disp: 'desktop' })} className={pill(device === 'desktop')}><T>Escritorio</T></a>
      </div>

      {!supported ? (
        <p className="rounded-xl bg-slate-50 px-4 py-3 font-brand text-sm text-brand-primary/60"><T>La medición se activa al aplicar la migración de base de datos de rendimiento.</T></p>
      ) : (
        <>
          {breaches.length > 0 ? (
            <div className="rounded-xl bg-red-50 px-4 py-3 font-brand text-sm text-red-700">
              {tx('{n} página(s) fuera del presupuesto (alguna métrica en «Lento»). Revisa imágenes pesadas, scripts de terceros y bloques que cambian de tamaño al cargar.', { n: breaches.length })}
            </div>
          ) : summary.length > 0 && (
            <div className="rounded-xl bg-emerald-50 px-4 py-3 font-brand text-sm text-emerald-800"><T>Todas las páginas con datos suficientes están dentro del presupuesto.</T></div>
          )}

          <div className="bg-white rounded-2xl shadow-sm overflow-x-auto">
            <table className="w-full text-sm font-brand">
              <thead className="bg-slate-50 text-brand-primary/60 text-xs uppercase">
                <tr>
                  <th className="text-left px-4 py-3"><T>Página</T></th>
                  <th className="text-left px-4 py-3"><T>Estado</T></th>
                  {COLS.map((m) => <th key={m} className="text-right px-4 py-3">{m} <span className="normal-case text-[10px]">p75</span></th>)}
                  <th className="text-right px-4 py-3"><T>Visitas</T></th>
                </tr>
              </thead>
              <tbody>
                {summary.length === 0 && (
                  <tr><td colSpan={COLS.length + 3} className="px-4 py-8 text-center text-brand-primary/40"><T>Aún no hay mediciones en este período.</T></td></tr>
                )}
                {summary.map((r: RouteVitals) => (
                  <tr key={r.route} className="border-t border-gray-100">
                    <td className="px-4 py-3 text-brand-primary"><code>{r.route}</code></td>
                    <td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-xs ${RATING_STYLE[r.worst]}`}>{tx(RATING_LABEL[r.worst])}</span></td>
                    {COLS.map((m) => {
                      const v = r.metrics[m]
                      return (
                        <td key={m} className="px-4 py-3 text-right tabular-nums">
                          {v ? <span className={`rounded px-1.5 py-0.5 ${RATING_STYLE[v.rating]}`}>{fmt(m, v.p75)}</span> : <span className="text-brand-primary/30">—</span>}
                        </td>
                      )
                    })}
                    <td className="px-4 py-3 text-right text-brand-primary/60 tabular-nums">{r.samples}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="font-brand text-xs text-brand-primary/50">
            {tx('Presupuesto (umbral «Bueno»): LCP ≤ {lcp}, INP ≤ {inp}, CLS ≤ {cls}. Se clasifica con al menos 5 visitas. {total} mediciones en el período.', {
              lcp: fmt('LCP', VITAL_BUDGET.LCP.good), inp: fmt('INP', VITAL_BUDGET.INP.good), cls: fmt('CLS', VITAL_BUDGET.CLS.good), total,
            })}
          </p>
        </>
      )}
    </div>
  )
}
