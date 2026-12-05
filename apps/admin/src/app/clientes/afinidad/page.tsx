import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { requireAdminDb } from '@/lib/admin-context'
import { userCanAccess } from '@/lib/roles'
import { getAdminTx } from '@/lib/ui-locale'
import AfinidadClient from './AfinidadClient'

export const metadata: Metadata = { title: 'Segmentos por afinidad' }
export const dynamic = 'force-dynamic'

/** HU-141 · Segmentos de clientes por afinidad (agrupamiento automático). */
export default async function AfinidadPage() {
  const tx = await getAdminTx()
  const { adminUser } = await requireAdminDb()
  if (!userCanAccess(adminUser, 'clientes')) redirect('/no-autorizado')
  return (
    <div className="space-y-6">
      <PageHeader title={tx('Segmentos por afinidad')} description="Grupos de clientes con gustos y hábitos de compra parecidos, para dirigir campañas y contenido." />
      <AfinidadClient />
    </div>
  )
}
