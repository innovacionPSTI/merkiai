import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { getMembershipPlan, describeInterval, hasActiveMarketing } from '@merkiai/database'
import { formatMoney } from '@merkiai/i18n'
import { getStoreContext } from '@/lib/store-context'
import { getMachineDb } from '@/lib/machine-db'
import { getT } from '@/lib/i18n-server'
import EnrollForm from '@/components/memberships/EnrollForm'

export const dynamic = 'force-dynamic'

async function load(slug: string) {
  const ctx = await getStoreContext().catch(() => null)
  if (!ctx) return null
  const db = getMachineDb(ctx.tenantId)
  const plan = await getMembershipPlan(db, { slug }).catch(() => null)
  if (!plan?.active) return null
  return { plan, optIn: await hasActiveMarketing(db, ctx.tenantId) }
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const r = await load((await params).slug)
  return r ? { title: r.plan.name, description: r.plan.description ?? undefined } : {}
}

/** E20 · HU-312 · ficha del plan + inscripción. */
export default async function MembershipPlanPage({ params }: { params: Promise<{ slug: string }> }) {
  const r = await load((await params).slug)
  if (!r) notFound()
  const { plan } = r
  const t = await getT('web.memberships')
  return (
    <div className="bg-brand-cream min-h-screen pt-24 pb-16">
      <div className="max-w-2xl mx-auto px-4 sm:px-6">
        <h1 className="font-display text-brand-primary text-3xl lg:text-4xl mb-2">{plan.name}</h1>
        <p className="font-brand text-2xl font-semibold text-brand-primary">{formatMoney(plan.amount, { currency: plan.currency })} <span className="text-base font-normal text-brand-primary/60">· {describeInterval(plan)}</span></p>
        <p className="font-brand text-sm text-brand-primary/60 mb-2">{plan.installments ? t('installments', { n: plan.installments }) : t('indefinite')}</p>
        {plan.trialDays > 0 && <p className="font-brand text-sm text-brand-primary mb-2">{t('trial', { days: plan.trialDays })}</p>}
        {plan.description && <p className="font-brand text-brand-primary/70 my-6 whitespace-pre-line">{plan.description}</p>}
        <EnrollForm plan={plan.slug} planName={plan.name} amount={plan.amount} currency={plan.currency} marketingOptIn={r.optIn} />
      </div>
    </div>
  )
}
