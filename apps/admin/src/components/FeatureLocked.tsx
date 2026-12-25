/**
 * E29 · HU-529 · Aviso uniforme cuando el plan no incluye una función: qué hace,
 * en qué plan está disponible y cómo obtenerla (en lugar de un 404).
 */
import Link from 'next/link'
import { PageHeader, T } from '@merkiai/ui'
import { entitlementDef, cheapestPlanWith } from '@merkiai/tenancy'
import { formatMoney } from '@merkiai/i18n'
import { getAdminUser } from '@/lib/auth'
import { canManageBilling } from '@/lib/billing'
import { getPublicPlans } from '@/lib/plan-catalog'
import { getAdminTx } from '@/lib/ui-locale'

export default async function FeatureLocked({ feature }: { feature: string }) {
  const tx = await getAdminTx()
  const def = entitlementDef(feature)
  const [plans, user] = await Promise.all([getPublicPlans(), getAdminUser().catch(() => null)])
  const plan = cheapestPlanWith(plans, feature)
  const canUpgrade = !!user && canManageBilling(user.role)
  const label = def ? tx(def.label) : feature
  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader title={label} />
      <section className="rounded-2xl border border-slate-200 bg-white p-6" aria-labelledby="locked-title">
        <p className="font-brand text-xs font-semibold uppercase tracking-wide text-amber-700"><T>No incluido en tu plan</T></p>
        <h2 id="locked-title" className="mt-1 font-display text-xl text-brand-primary">{label}</h2>
        {def?.description && <p className="mt-2 font-brand text-sm text-brand-primary/70">{tx(def.description)}</p>}
        <p className="mt-4 font-brand text-sm text-brand-primary">
          {plan
            ? <>{tx('Disponible en el plan')} <strong>{plan.name}</strong>{plan.price_cents > 0 && <> · {formatMoney(plan.price_cents / 100, { currency: plan.currency })} / {tx('mes')}</>}</>
            : tx('Escríbenos para activarla en tu tienda.')}
        </p>
        <div className="mt-5">
          {canUpgrade
            ? <Link href="/facturacion" className="inline-flex rounded-full bg-brand-primary px-4 py-2 font-brand text-sm text-brand-cream hover:opacity-90"><T>Ver Mi plan Merkiai</T></Link>
            : <p className="font-brand text-xs text-brand-primary/60"><T>Pídele al administrador de la tienda que mejore el plan.</T></p>}
        </div>
      </section>
    </div>
  )
}

