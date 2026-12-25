import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { getAdminUser } from '@/lib/auth'
import { userCanAccess, userCanManageData } from '@/lib/roles'
import { getAdminTx } from '@/lib/ui-locale'
import { verticalAccess, lockedByPlan } from '@/lib/vertical-gate'
import { FEATURES } from '@merkiai/tenancy'
import { getPanelSupervisorScope } from '@merkiai/database'
import { getAdminDb } from '@/lib/admin-db'
import PosAdmin from './PosAdmin'
import FeatureLocked from '@/components/FeatureLocked'

export const metadata: Metadata = { title: 'Punto de venta' }
export const dynamic = 'force-dynamic'

/** E25 · tablero, cajas, cajeros, sesiones y mesas del POS (pos.merkiai.com). */
export default async function PosPage() {
  const tx = await getAdminTx()
  const user = await getAdminUser()
  if (!user || !userCanAccess(user, 'pedidos')) redirect('/no-autorizado')
  if (!(await verticalAccess('pedidos', FEATURES.POS))) {
    if (await lockedByPlan(FEATURES.POS)) return <FeatureLocked feature={FEATURES.POS} />
    redirect('/no-autorizado')
  }
  const canEdit = userCanManageData(user)
  // HU-524 · un supervisor de sede corrige asesores y fija metas de sus sedes.
  const canEditGoals = canEdit || !!(await getPanelSupervisorScope(getAdminDb(user.tenantId), user.tenantId, user.email).catch(() => null))
  return (
    <div className="space-y-6">
      <PageHeader title={tx('Punto de venta')} description={tx('Cajas emparejadas en pos.merkiai.com, cajeros con PIN, arqueos, mesas y alertas de la operación.')} />
      <PosAdmin canEdit={canEdit} canEditGoals={canEditGoals} posUrl={process.env.NEXT_PUBLIC_POS_URL ?? 'https://pos.merkiai.com'} />
    </div>
  )
}
