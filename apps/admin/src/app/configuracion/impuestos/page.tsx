import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { getAdminUser } from '@/lib/auth'
import { userCanAccess, userCanManageData } from '@/lib/roles'
import { getAdminTx } from '@/lib/ui-locale'
import ImpuestosClient from './ImpuestosClient'

export const metadata: Metadata = { title: 'Impuestos · Configuración' }
export const dynamic = 'force-dynamic'

/** HU-149 · clases de impuesto y tarifas por destino. */
export default async function ImpuestosPage() {
  const tx = await getAdminTx()
  const user = await getAdminUser()
  if (!user || !userCanAccess(user, 'configuracion') || !userCanManageData(user)) redirect('/no-autorizado')
  return (
    <div className="space-y-6">
      <PageHeader title={tx('Impuestos')} description={tx('Clases de impuesto para tus productos y la tarifa de cada una según el país o la región de entrega.')} />
      <ImpuestosClient />
    </div>
  )
}
