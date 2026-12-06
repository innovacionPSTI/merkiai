import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { getAdminUser } from '@/lib/auth'
import { userCanAccess, userCanManageData } from '@/lib/roles'
import { getAdminTx } from '@/lib/ui-locale'
import { verticalAccess } from '@/lib/vertical-gate'
import { FEATURES } from '@merkiai/tenancy'
import PosAdmin from './PosAdmin'

export const metadata: Metadata = { title: 'Punto de venta' }
export const dynamic = 'force-dynamic'

/** E25 · tablero, cajas, cajeros, sesiones y mesas del POS (pos.merkiai.com). */
export default async function PosPage() {
  const tx = await getAdminTx()
  const user = await getAdminUser()
  if (!user || !userCanAccess(user, 'pedidos')) redirect('/no-autorizado')
  if (!(await verticalAccess('pedidos', FEATURES.POS))) redirect('/no-autorizado')
  return (
    <div className="space-y-6">
      <PageHeader title={tx('Punto de venta')} description={tx('Cajas emparejadas en pos.merkiai.com, cajeros con PIN, arqueos, mesas y alertas de la operación.')} />
      <PosAdmin canEdit={userCanManageData(user)} posUrl={process.env.NEXT_PUBLIC_POS_URL ?? 'https://pos.merkiai.com'} />
    </div>
  )
}
