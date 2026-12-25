import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { getAdminUser } from '@/lib/auth'
import { userCanAccess, userCanManageData } from '@/lib/roles'
import { getAdminTx } from '@/lib/ui-locale'
import FacturacionClient from './FacturacionClient'

export const metadata: Metadata = { title: 'Facturación electrónica · Configuración' }
export const dynamic = 'force-dynamic'

/** HU-166 · datos fiscales, numeración, proveedor y documentos emitidos. */
export default async function FacturacionPage() {
  const tx = await getAdminTx()
  const user = await getAdminUser()
  if (!user || !userCanAccess(user, 'configuracion') || !userCanManageData(user)) redirect('/no-autorizado')
  return (
    <div className="space-y-6">
      <PageHeader title={tx('Factura electrónica (DIAN)')} description={tx('Tus datos fiscales, la numeración autorizada y el proveedor tecnológico que emite las facturas de los pedidos pagados.')} />
      <FacturacionClient />
    </div>
  )
}
