import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { getAdminUser } from '@/lib/auth'
import { userCanAccess, userCanManageData } from '@/lib/roles'
import { getAdminTx } from '@/lib/ui-locale'
import IntegracionesClient from './IntegracionesClient'

export const metadata: Metadata = { title: 'Integraciones y API · Configuración' }
export const dynamic = 'force-dynamic'

/** HU-165 · webhooks salientes y llaves de la API pública. */
export default async function IntegracionesPage() {
  const tx = await getAdminTx()
  const adminUser = await getAdminUser()
  if (!adminUser || !userCanAccess(adminUser, 'configuracion') || !userCanManageData(adminUser)) redirect('/no-autorizado')
  return (
    <div className="space-y-6">
      <PageHeader title={tx('Integraciones y API')} description="Conecta tu ERP, contabilidad o marketplaces: avisos automáticos (webhooks) y acceso de lectura a pedidos y productos." />
      <IntegracionesClient />
    </div>
  )
}
