import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { getAdminUser } from '@/lib/auth'
import { userCanAccess, userCanManageData } from '@/lib/roles'
import { getAdminTx } from '@/lib/ui-locale'
import IntranetAdmin from './IntranetAdmin'

export const metadata: Metadata = { title: 'Intranet' }
export const dynamic = 'force-dynamic'

/** E23 · HU-343 · grupos de acceso y archivos privados de la intranet. */
export default async function IntranetPage() {
  const tx = await getAdminTx()
  const user = await getAdminUser()
  if (!user || !userCanAccess(user, 'contenido')) redirect('/no-autorizado')
  return (
    <div className="space-y-6">
      <PageHeader title={tx('Intranet')} description={tx('Grupos de personas para limitar páginas y archivos privados que solo ven quienes tienen acceso.')} />
      <IntranetAdmin canEdit={userCanManageData(user)} />
    </div>
  )
}
