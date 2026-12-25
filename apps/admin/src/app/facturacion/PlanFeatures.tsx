/**
 * E29 · HU-529 · «Más funciones»: lo que el plan actual no incluye y el plan más
 * barato que lo trae. Sin control plane no se muestra nada.
 */
import { T } from '@merkiai/ui'
import { featuresNotIncluded, cheapestPlanWith } from '@merkiai/tenancy'
import { getTenantEntitlements } from '@/lib/entitlements'
import { getPublicPlans } from '@/lib/plan-catalog'
import { getAdminTx } from '@/lib/ui-locale'

export default async function PlanFeatures({ tenantId }: { tenantId: string }) {
  const tx = await getAdminTx()
  const [{ entitlements }, plans] = await Promise.all([
    getTenantEntitlements(tenantId).catch(() => ({ entitlements: null })),
    getPublicPlans(),
  ])
  const missing = featuresNotIncluded(entitlements)
  if (!missing.length) return null
  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-6" aria-labelledby="more-features">
      <h3 id="more-features" className="font-display text-lg text-brand-primary mb-1"><T>Más funciones</T></h3>
      <p className="font-brand text-xs text-brand-primary/50 mb-3"><T>Tu plan actual no incluye estas funciones.</T></p>
      <ul className="divide-y divide-gray-100">
        {missing.map((d) => {
          const plan = cheapestPlanWith(plans, d.key)
          return (
            <li key={d.key} className="py-2.5 font-brand text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-brand-primary">{tx(d.label)}</span>
                <span className="text-xs text-brand-primary/60">{plan ? <>{tx('Disponible en el plan')} <strong>{plan.name}</strong></> : tx('Bajo solicitud')}</span>
              </div>
              <p className="text-xs text-brand-primary/50">{tx(d.description)}</p>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
