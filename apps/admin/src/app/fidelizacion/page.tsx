import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { FEATURES } from '@merkiai/tenancy'
import { getLoyaltyProgram, getLoyaltySummary } from '@merkiai/database'
import { verticalAccess, lockedByPlan } from '@/lib/vertical-gate'
import { userCanManageData } from '@/lib/roles'
import { getAdminTx } from '@/lib/ui-locale'
import LoyaltyClient from './LoyaltyClient'
import FeatureLocked from '@/components/FeatureLocked'

export const metadata: Metadata = { title: 'Fidelización' }
export const dynamic = 'force-dynamic'

/** HU-167 · programa de puntos: reglas, resumen, ranking y ajustes por cliente. */
export default async function FidelizacionPage() {
  const tx = await getAdminTx()
  const g = await verticalAccess('clientes', FEATURES.LOYALTY)
  if (!g) {
    if (await lockedByPlan(FEATURES.LOYALTY)) return <FeatureLocked feature={FEATURES.LOYALTY} />
    redirect('/no-autorizado')
  }
  const program = await getLoyaltyProgram(g.db, g.user.tenantId)
  const summary = await getLoyaltySummary(g.db, g.user.tenantId, program).catch(() => null)
  return (
    <div className="space-y-6">
      <PageHeader title={tx('Fidelización')} description={tx('Tus clientes ganan puntos con cada compra pagada y los cambian por saldo a favor para su próxima compra.')} />
      <LoyaltyClient initialProgram={program} initialSummary={summary} canEdit={userCanManageData(g.user)} />
    </div>
  )
}
