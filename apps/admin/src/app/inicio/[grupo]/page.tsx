/**
 * E29 · HU-528 · Inicio de un grupo del menú: 3–4 indicadores y accesos a sus opciones.
 */
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader, T } from '@merkiai/ui'
import { getGroupKpis, isKpiGroup, getStoreConfig } from '@merkiai/database'
import { resolveFeature } from '@merkiai/tenancy'
import { formatMoney } from '@merkiai/i18n'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { userCanAccess } from '@/lib/roles'
import { getTenantEntitlements } from '@/lib/entitlements'
import { FEATURES as FLAGS } from '@/lib/features'
import { GROUP_HOME, visibleLinks } from '@/lib/group-home'
import { getAdminTx } from '@/lib/ui-locale'
import FeatureLocked from '@/components/FeatureLocked'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: Promise<{ grupo: string }> }): Promise<Metadata> {
  const { grupo } = await params
  return { title: isKpiGroup(grupo) ? `${GROUP_HOME[grupo].title} · Inicio` : 'Inicio' }
}

export default async function GroupHomePage({ params }: { params: Promise<{ grupo: string }> }) {
  const { grupo } = await params
  if (!isKpiGroup(grupo)) notFound()
  const tx = await getAdminTx()
  const user = await getAdminUser()
  const home = GROUP_HOME[grupo]
  if (!user || !home.sections.some((s) => userCanAccess(user, s))) redirect('/no-autorizado')
  const { entitlements } = await getTenantEntitlements(user.tenantId).catch(() => ({ entitlements: null }))
  const has = (k: string) => (k === 'inventory' && FLAGS.inventory) || resolveFeature(entitlements, k)
  if (home.feature && !has(home.feature)) return <FeatureLocked feature={home.feature} />

  const db = getAdminDb(user.tenantId)
  const threshold = grupo === 'inventario' ? (await getStoreConfig(db, user.tenantId).catch(() => null))?.low_stock_threshold : undefined
  const kpis = (await getGroupKpis(db, user.tenantId, grupo, { lowStockThreshold: threshold ?? undefined, receivables: has('receivables') })).filter((k) => k.value !== null)
  const links = visibleLinks(home, (s) => userCanAccess(user, s), has)

  return (
    <div className="space-y-6">
      <PageHeader title={tx(home.title)} description={tx(home.description)} />
      {kpis.length > 0 && (
        <section aria-label={tx('Indicadores')} className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {kpis.map((k) => (
            <Link key={k.key} href={k.href} className={`rounded-2xl bg-white p-5 shadow-sm hover:shadow-md transition-shadow ${k.tone === 'warn' ? 'ring-1 ring-amber-300' : ''}`}>
              <p className="font-brand text-xs text-brand-primary/60">{tx(k.label)}</p>
              <p className="mt-1 font-display text-2xl text-brand-primary">
                {Array.isArray(k.value)
                  ? (k.value.length ? k.value.map((m) => formatMoney(m.amount, { currency: m.currency })).join(' · ') : formatMoney(0, { currency: 'COP' }))
                  : k.value}
              </p>
            </Link>
          ))}
        </section>
      )}
      {links.length > 0 && (
        <section aria-labelledby="group-links" className="rounded-2xl bg-white p-5 shadow-sm">
          <h2 id="group-links" className="font-brand font-semibold text-brand-primary mb-3"><T>Ir a</T></h2>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {links.map((l) => (
              <li key={l.href}>
                <Link href={l.href} className="block rounded-xl border border-brand-primary/10 px-4 py-3 font-brand text-sm text-brand-primary hover:bg-brand-primary/5">{tx(l.label)} →</Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
