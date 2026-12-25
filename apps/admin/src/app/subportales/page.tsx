import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { getAdminUser } from '@/lib/auth'
import { userCanAccess } from '@/lib/roles'
import { getAdminTx } from '@/lib/ui-locale'
import { verticalAccess, lockedByPlan } from '@/lib/vertical-gate'
import { FEATURES } from '@merkiai/tenancy'
import SubportalsAdmin from './SubportalsAdmin'
import FeatureLocked from '@/components/FeatureLocked'

export const metadata: Metadata = { title: 'Sub-portales' }
export const dynamic = 'force-dynamic'

/** E23 · HU-341 · sub-portales del sitio: ruta, editores, publicación, tema y visitas. */
export default async function SubportalesPage() {
  const tx = await getAdminTx()
  const user = await getAdminUser()
  if (!user || !userCanAccess(user, 'contenido')) redirect('/no-autorizado')
  if (!(await verticalAccess('contenido', FEATURES.SUBPORTALS))) {
    if (await lockedByPlan(FEATURES.SUBPORTALS)) return <FeatureLocked feature={FEATURES.SUBPORTALS} />
    redirect('/no-autorizado')
  }
  return (
    <div className="space-y-6">
      <PageHeader title={tx('Sub-portales')} description={tx('Portales dentro del sitio (p. ej. facultades) con su dirección, menú, encabezado y pie, color, editores y visitas propios.')} />
      <SubportalsAdmin isAdmin={user.role === 'admin' || user.role === 'super_admin'} siteUrl={process.env.NEXT_PUBLIC_SITE_URL ?? ''} />
    </div>
  )
}
