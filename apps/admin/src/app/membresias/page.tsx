import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { listMemberships, listMembershipPlans, resolveActivePayment, recurringCapabilities, type MembershipStatus } from '@merkiai/database'
import { FEATURES } from '@merkiai/tenancy'
import { verticalAccess, lockedByPlan } from '@/lib/vertical-gate'
import { getAdminTx } from '@/lib/ui-locale'
import MembershipsHub from './MembershipsHub'
import FeatureLocked from '@/components/FeatureLocked'

export const metadata: Metadata = { title: 'Membresías' }
export const dynamic = 'force-dynamic'

const STATUSES: MembershipStatus[] = ['pending', 'trialing', 'active', 'past_due', 'suspended', 'ended']

/** E20 · HU-311/312/313 · membresías y matrículas: inscritos por estado y planes. */
export default async function MembresiasPage({ searchParams }: { searchParams: Promise<{ vista?: string; estado?: string; plan?: string; q?: string }> }) {
  const tx = await getAdminTx()
  const g = await verticalAccess('clientes', FEATURES.MEMBERSHIPS)
  if (!g) {
    if (await lockedByPlan(FEATURES.MEMBERSHIPS)) return <FeatureLocked feature={FEATURES.MEMBERSHIPS} />
    redirect('/no-autorizado')
  }
  const sp = await searchParams
  const vista = sp.vista === 'planes' ? 'planes' : 'inscritos'
  const status = STATUSES.includes(sp.estado as MembershipStatus) ? (sp.estado as MembershipStatus) : undefined
  const [{ plans, supported }, list, active] = await Promise.all([
    listMembershipPlans(g.db),
    listMemberships(g.db, { status, planId: Number(sp.plan) || undefined, q: sp.q }),
    resolveActivePayment(g.db, g.user.tenantId).catch(() => null),
  ])
  return (
    <div className="space-y-6">
      <PageHeader title={tx('Membresías')} description={tx('Matrículas, cuotas y membresías recurrentes: quién está activo, en mora o suspendido, y los planes que vendes.')} />
      <MembershipsHub
        vista={vista} supported={supported && list.supported} plans={plans} memberships={list.rows} counts={list.counts}
        filters={{ estado: status ?? '', plan: sp.plan ?? '', q: sp.q ?? '' }}
        gateway={active?.provider ?? null} capabilities={recurringCapabilities(active?.provider)}
      />
    </div>
  )
}
