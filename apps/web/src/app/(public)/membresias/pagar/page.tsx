import type { Metadata } from 'next'
import { verifyChargeLink, getCharge, getMembership, getMembershipPlan } from '@merkiai/database'
import { formatMoney, formatDate } from '@merkiai/i18n'
import { getStoreContext } from '@/lib/store-context'
import { getMachineDb } from '@/lib/machine-db'
import { getT } from '@/lib/i18n-server'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Pagar cuota', robots: { index: false } }

/** E20 · HU-313 · pago de una cuota desde el enlace firmado del correo o de Mi cuenta. */
export default async function PayChargePage({ searchParams }: { searchParams: Promise<{ c?: string; s?: string; error?: string }> }) {
  const sp = await searchParams
  const t = await getT('web.memberships')
  const ctx = await getStoreContext().catch(() => null)
  const chargeId = Number(sp.c)
  const valid = !!ctx && verifyChargeLink(ctx.tenantId, chargeId, sp.s, process.env.INTERNAL_API_SECRET)
  const db = valid ? getMachineDb(ctx!.tenantId) : null
  const charge = db ? await getCharge(db, chargeId) : null
  const membership = db && charge ? await getMembership(db, charge.membershipId) : null
  const plan = db && membership ? await getMembershipPlan(db, { id: membership.planId }) : null

  let body: React.ReactNode
  if (!valid || !charge || !plan) body = <p className="font-brand text-brand-primary/70">{t('invalid_link')}</p>
  else if (charge.status === 'paid') body = <p role="status" className="font-brand text-brand-primary">{t('paid')}</p>
  else if (charge.status !== 'pending' || membership?.status === 'ended') body = <p className="font-brand text-brand-primary/70">{t('not_payable')}</p>
  else body = (
    <form method="post" action="/api/memberships/pay" className="space-y-4">
      <input type="hidden" name="c" value={charge.id} />
      <input type="hidden" name="s" value={sp.s} />
      <p className="font-brand text-brand-primary">{t('pay_cycle', { cycle: charge.cycle, plan: plan.name })}</p>
      <dl className="grid grid-cols-2 gap-2 font-brand text-sm">
        <dt className="text-brand-primary/60">{t('amount')}</dt><dd className="text-right font-semibold text-brand-primary">{formatMoney(charge.amount, { currency: charge.currency })}</dd>
        <dt className="text-brand-primary/60">{t('due')}</dt><dd className="text-right text-brand-primary">{formatDate(charge.dueAt)}</dd>
      </dl>
      {sp.error && <p role="alert" className="font-brand text-sm text-red-600">{sp.error}</p>}
      <button type="submit" className="w-full rounded-full bg-brand-primary px-6 py-3 font-brand text-sm font-semibold text-brand-cream hover:bg-brand-dark">{t('pay_button')}</button>
    </form>
  )
  return (
    <div className="bg-brand-cream min-h-screen pt-24 pb-16">
      <div className="max-w-md mx-auto px-4 sm:px-6">
        <h1 className="font-display text-brand-primary text-3xl mb-6">{t('pay_title')}</h1>
        <div className="rounded-2xl bg-white p-6 shadow-sm">{body}</div>
      </div>
    </div>
  )
}
