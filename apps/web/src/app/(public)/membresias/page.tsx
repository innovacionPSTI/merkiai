import Link from 'next/link'
import type { Metadata } from 'next'
import { listMembershipPlans, describeInterval } from '@merkiai/database'
import { formatMoney } from '@merkiai/i18n'
import { getStoreContext } from '@/lib/store-context'
import { getMachineDb } from '@/lib/machine-db'
import { getT } from '@/lib/i18n-server'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Planes y membresías' }

/** E20 · HU-312 · planes activos de la tienda. */
export default async function MembershipPlansPage() {
  const t = await getT('web.memberships')
  const ctx = await getStoreContext().catch(() => null)
  const { plans } = ctx ? await listMembershipPlans(getMachineDb(ctx.tenantId), { activeOnly: true }) : { plans: [] }
  return (
    <div className="bg-brand-cream min-h-screen pt-24 pb-16">
      <div className="max-w-5xl mx-auto px-4 sm:px-6">
        <h1 className="font-display text-brand-primary text-3xl lg:text-4xl mb-2">{t('index_title')}</h1>
        <p className="font-brand text-brand-primary/70 mb-10">{t('index_intro')}</p>
        {plans.length === 0 ? (
          <p className="font-brand text-brand-primary/60">{t('empty')}</p>
        ) : (
          <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {plans.map((p) => (
              <li key={p.id} className="rounded-2xl bg-white p-6 shadow-sm flex flex-col">
                <h2 className="font-display text-xl text-brand-primary">{p.name}</h2>
                <p className="font-brand text-2xl font-semibold text-brand-primary mt-3">{formatMoney(p.amount, { currency: p.currency })}</p>
                <p className="font-brand text-sm text-brand-primary/60">{describeInterval(p)}</p>
                {p.trialDays > 0 && <p className="font-brand text-sm text-brand-primary mt-1">{t('trial', { days: p.trialDays })}</p>}
                {p.description && <p className="font-brand text-sm text-brand-primary/70 mt-3 line-clamp-4">{p.description}</p>}
                <Link href={`/membresias/${p.slug}`} className="mt-auto pt-5 inline-block">
                  <span className="inline-block rounded-full bg-brand-primary px-5 py-2 font-brand text-sm text-brand-cream">{t('view')}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
