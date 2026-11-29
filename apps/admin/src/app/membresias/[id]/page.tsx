import { notFound, redirect } from 'next/navigation'
import type { Metadata } from 'next'
import Link from 'next/link'
import { PageHeader } from '@merkiai/ui'
import { getMembershipDetail } from '@merkiai/database'
import { FEATURES } from '@merkiai/tenancy'
import { verticalAccess } from '@/lib/vertical-gate'
import { getAdminTx } from '@/lib/ui-locale'
import MembershipDetail from './MembershipDetail'

export const metadata: Metadata = { title: 'Membresía' }
export const dynamic = 'force-dynamic'

/** E20 · HU-311/313 · detalle: cuotas, historial y acciones administrativas auditadas. */
export default async function MembershipPage({ params }: { params: Promise<{ id: string }> }) {
  const tx = await getAdminTx()
  const g = await verticalAccess('clientes', FEATURES.MEMBERSHIPS)
  if (!g) redirect('/no-autorizado')
  const d = await getMembershipDetail(g.db, Number((await params).id))
  if (!d) notFound()
  return (
    <div className="space-y-6">
      <Link href="/membresias" className="font-brand text-sm text-brand-primary/60 hover:text-brand-primary">← {tx('Membresías')}</Link>
      <PageHeader title={d.membership.customerName || d.membership.customerEmail} description={d.plan?.name ?? ''} />
      <MembershipDetail
        membership={d.membership} plan={d.plan} charges={d.charges}
        events={d.events.map((e) => ({ id: Number(e.id), type: String(e.type), actor: e.actor_email ?? null, at: String(e.created_at) }))}
      />
    </div>
  )
}
