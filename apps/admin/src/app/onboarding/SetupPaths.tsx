/**
 * E29 · HU-531 · Tres caminos de puesta a punto con su avance (servidor).
 */
import Link from 'next/link'
import { T } from '@merkiai/ui'
import { getSetupFacts } from '@merkiai/database'
import { featureAllowed, resolveFeature, FEATURES } from '@merkiai/tenancy'
import { getAdminDb } from '@/lib/admin-db'
import { getTenantEntitlements } from '@/lib/entitlements'
import { listCustomDomains } from '@/lib/custom-domains'
import { FEATURES as FLAGS } from '@/lib/features'
import { buildSetupPaths, overallPercent } from '@/lib/setup-paths'
import { getAdminTx } from '@/lib/ui-locale'

export default async function SetupPaths({ tenantId }: { tenantId: string }) {
  const tx = await getAdminTx()
  const [facts, { entitlements }, domains] = await Promise.all([
    getSetupFacts(getAdminDb(tenantId), tenantId),
    getTenantEntitlements(tenantId).catch(() => ({ entitlements: null })),
    listCustomDomains(tenantId).catch(() => []),
  ])
  const paths = buildSetupPaths({
    ...facts,
    messaging: featureAllowed(entitlements, FEATURES.MESSAGING) ? facts.messaging : null,
    marketing: resolveFeature(entitlements, FEATURES.MARKETING) ? facts.marketing : null,
    domain: resolveFeature(entitlements, FEATURES.CUSTOM_DOMAIN) ? domains.some((d) => d.status === 'active' || d.status === 'verified') : null,
    pageBuilder: FLAGS.pageBuilder || resolveFeature(entitlements, FEATURES.PAGE_BUILDER),
  })
  const total = overallPercent(paths)
  return (
    <section aria-labelledby="setup-paths" className="mb-8">
      <div className="mb-3 flex items-end justify-between gap-4">
        <h2 id="setup-paths" className="font-display text-xl text-brand-primary"><T>Tu tienda, paso a paso</T></h2>
        <p className="font-brand text-sm text-brand-primary/60">{tx('Avance')} <strong className="text-brand-primary">{total}%</strong></p>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {paths.map((p) => (
          <article key={p.key} className="rounded-2xl bg-white p-5 shadow-sm" aria-labelledby={`path-${p.key}`}>
            <div className="flex items-baseline justify-between gap-2">
              <h3 id={`path-${p.key}`} className="font-brand font-semibold text-brand-primary">{tx(p.title)}</h3>
              <span className="font-brand text-xs text-brand-primary/60">{p.done}/{p.steps.length}</span>
            </div>
            <p className="font-brand text-xs text-brand-primary/50">{tx(p.description)}</p>
            <div className="mt-3 h-1.5 rounded-full bg-brand-primary/10" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p.percent} aria-label={tx(p.title)}>
              <div className="h-1.5 rounded-full bg-brand-primary" style={{ width: `${p.percent}%` }} />
            </div>
            <ul className="mt-4 space-y-2">
              {p.steps.map((s) => (
                <li key={s.key}>
                  <Link href={s.href} className="group flex items-start gap-2.5 rounded-lg p-1.5 hover:bg-brand-primary/5">
                    <span aria-hidden className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border text-[10px] ${s.done ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-brand-primary/30'}`}>{s.done ? '✓' : ''}</span>
                    <span className="min-w-0">
                      <span className={`block font-brand text-sm ${s.done ? 'text-brand-primary/50 line-through' : 'text-brand-primary'}`}>{tx(s.label)}</span>
                      {!s.done && <span className="block font-brand text-xs text-brand-primary/50">{tx(s.hint)}</span>}
                      <span className="sr-only">{s.done ? tx('Listo') : tx('Pendiente')}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </section>
  )
}
