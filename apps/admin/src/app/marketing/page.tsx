import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import Link from 'next/link'
import { PageHeader } from '@merkiai/ui'
import { getCampaignReport, getTracking, hasActiveMarketing } from '@merkiai/database'
import { FEATURES } from '@merkiai/tenancy'
import { formatMoney, formatNumber } from '@merkiai/i18n'
import { verticalAccess, lockedByPlan } from '@/lib/vertical-gate'
import { getAdminTx } from '@/lib/ui-locale'
import FeatureLocked from '@/components/FeatureLocked'

export const metadata: Metadata = { title: 'Campañas' }
export const dynamic = 'force-dynamic'

const RANGES = [7, 30, 90, 365]

/** E22 · HU-331 · conversiones por campaña (primer toque): pedidos pagados, leads y solicitudes. */
export default async function MarketingPage({ searchParams }: { searchParams: Promise<{ dias?: string }> }) {
  const tx = await getAdminTx()
  const g = await verticalAccess('pedidos', FEATURES.MARKETING)
  if (!g) {
    if (await lockedByPlan(FEATURES.MARKETING)) return <FeatureLocked feature={FEATURES.MARKETING} />
    redirect('/no-autorizado')
  }
  const days = RANGES.includes(Number((await searchParams).dias)) ? Number((await searchParams).dias) : 30
  const [report, tracking, esp] = await Promise.all([
    getCampaignReport(g.db, days),
    getTracking(g.db, g.user.tenantId),
    hasActiveMarketing(g.db, g.user.tenantId),
  ])
  const pixels = Object.keys(tracking).length
  const totals = report.rows.reduce((a, r) => ({ orders: a.orders + r.orders, revenue: a.revenue + r.revenue, leads: a.leads + r.leads, requests: a.requests + r.requests }), { orders: 0, revenue: 0, leads: 0, requests: 0 })
  const attributed = report.rows.filter((r) => r.source !== '(directo)').reduce((a, r) => a + r.revenue, 0)

  return (
    <div className="space-y-6">
      <PageHeader title={tx('Campañas y atribución')} description={tx('De dónde vienen tus ventas y contactos según la campaña de su primera visita (utm_source, utm_medium, utm_campaign).')} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label={tx('Periodo')} className="flex gap-1">
          {RANGES.map((d) => (
            <Link key={d} href={`/marketing?dias=${d}`} aria-current={d === days ? 'page' : undefined}
              className={`rounded-full px-3 py-1.5 font-brand text-sm ${d === days ? 'bg-brand-primary text-white' : 'bg-white border border-gray-200 text-brand-primary'}`}>
              {tx('{n} días', { n: d })}
            </Link>
          ))}
        </nav>
        <div className="flex gap-2">
          <a href={`/api/admin/marketing/campaigns?dias=${days}&format=csv`} className="rounded-full border border-gray-200 bg-white px-4 py-1.5 font-brand text-sm text-brand-primary">{tx('Exportar CSV')}</a>
          <Link href="/configuracion/marketing" className="rounded-full border border-gray-200 bg-white px-4 py-1.5 font-brand text-sm text-brand-primary">{tx('Píxeles y email-marketing')}</Link>
        </div>
      </div>

      {(!pixels || !esp) && (
        <p className="rounded-2xl border border-amber-200 bg-amber-50 p-4 font-brand text-sm text-amber-900">
          {!pixels ? tx('Aún no configuras píxeles de medición.') : ''} {!esp ? tx('No hay un email-marketing conectado.') : ''}{' '}
          <Link href="/configuracion/marketing" className="underline">{tx('Configurar')}</Link>
        </p>
      )}

      {!report.supported ? (
        <p className="rounded-2xl border border-gray-200 bg-white p-6 font-brand text-sm text-brand-primary/70">{tx('El reporte estará disponible cuando se aplique la migración 93 (atribución de campañas).')}</p>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-4">
            {[
              [tx('Pedidos pagados'), formatNumber(totals.orders)],
              [tx('Ingresos'), formatMoney(totals.revenue)],
              [tx('Ingresos atribuidos a campañas'), formatMoney(attributed)],
              [tx('Leads y solicitudes'), formatNumber(totals.leads + totals.requests)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-2xl border border-gray-200 bg-white p-4">
                <p className="font-brand text-xs text-brand-primary/60">{label}</p>
                <p className="font-brand text-xl font-semibold text-brand-primary mt-1">{value}</p>
              </div>
            ))}
          </div>
          <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white">
            <table className="w-full font-brand text-sm">
              <thead className="bg-gray-50 text-left text-brand-primary/70">
                <tr>
                  <th scope="col" className="px-4 py-2">{tx('Fuente')}</th>
                  <th scope="col" className="px-4 py-2">{tx('Medio')}</th>
                  <th scope="col" className="px-4 py-2">{tx('Campaña')}</th>
                  <th scope="col" className="px-4 py-2 text-right">{tx('Pedidos')}</th>
                  <th scope="col" className="px-4 py-2 text-right">{tx('Ingresos')}</th>
                  <th scope="col" className="px-4 py-2 text-right">{tx('Leads')}</th>
                  <th scope="col" className="px-4 py-2 text-right">{tx('Solicitudes')}</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.length === 0 && (
                  <tr><td colSpan={7} className="px-4 py-8 text-center text-brand-primary/60">{tx('Sin conversiones en este periodo.')}</td></tr>
                )}
                {report.rows.map((r) => (
                  <tr key={`${r.source}|${r.medium}|${r.campaign}`} className="border-t border-gray-100">
                    <td className="px-4 py-2 text-brand-primary">{r.source === '(directo)' ? tx('Directo / sin campaña') : r.source}</td>
                    <td className="px-4 py-2 text-brand-primary/70">{r.medium}</td>
                    <td className="px-4 py-2 text-brand-primary/70">{r.campaign}</td>
                    <td className="px-4 py-2 text-right">{formatNumber(r.orders)}</td>
                    <td className="px-4 py-2 text-right">{formatMoney(r.revenue)}</td>
                    <td className="px-4 py-2 text-right">{formatNumber(r.leads)}</td>
                    <td className="px-4 py-2 text-right">{formatNumber(r.requests)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="font-brand text-xs text-brand-primary/50">{tx('Ingresos en la moneda base de la tienda. La atribución solo existe para visitantes que aceptaron las cookies de analítica.')}</p>
        </>
      )}
    </div>
  )
}
