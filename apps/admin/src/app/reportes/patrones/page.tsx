import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { requireAdminDb } from '@/lib/admin-context'
import { userCanAccess } from '@/lib/roles'
import { aiAvailableForTenant } from '@/lib/ai-context'
import { getAdminTx } from '@/lib/ui-locale'
import PatronesClient from './PatronesClient'

export const metadata: Metadata = { title: 'Patrones de compra' }
export const dynamic = 'force-dynamic'

/** HU-142 · Patrones de compra (agregados) + resumen opcional con IA. */
export default async function PatronesPage() {
  const tx = await getAdminTx()
  const { adminUser } = await requireAdminDb()
  if (!userCanAccess(adminUser, 'pedidos')) redirect('/no-autorizado')
  return (
    <div className="space-y-6">
      <PageHeader title={tx('Patrones de compra')} description="Productos que se compran juntos, embudo por producto, días y horas de compra y abandono de carrito." />
      <PatronesClient aiEnabled={await aiAvailableForTenant(adminUser.tenantId).catch(() => false)} />
    </div>
  )
}
