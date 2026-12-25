import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { listInstances, getProviderDef, MARKETING_PROVIDERS, getTracking } from '@merkiai/database'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { userCanAccess } from '@/lib/roles'
import { maskInstance, publicProviders } from '@/lib/mask-instance'
import IntegrationInstancesForm from '../IntegrationInstancesForm'
import TrackingForm from './TrackingForm'
import { getAdminTx } from '@/lib/ui-locale'

export const metadata: Metadata = { title: 'Marketing · Configuración' }
export const dynamic = 'force-dynamic'

/** E22 · HU-330/332 · píxeles de medición y proveedor de email-marketing. */
export default async function ConfigMarketingPage() {
  const tx = await getAdminTx()
  const adminUser = await getAdminUser()
  if (!adminUser || !userCanAccess(adminUser, 'configuracion')) redirect('/no-autorizado')
  if (adminUser.role !== 'super_admin' && adminUser.role !== 'admin') redirect('/configuracion/general')

  const db = getAdminDb(adminUser.tenantId)
  const [raw, tracking] = await Promise.all([
    listInstances(db, adminUser.tenantId, 'marketing').catch(() => []),
    getTracking(db, adminUser.tenantId),
  ])
  const instances = raw.map((i) => maskInstance(i, getProviderDef('marketing', i.provider)))

  return (
    <div className="space-y-10">
      <PageHeader title={tx('Píxeles y email-marketing')} description={tx('Píxeles de medición y email-marketing. Los píxeles solo se cargan cuando el visitante acepta las cookies de su categoría.')} />
      <TrackingForm initial={tracking} />
      <section>
        <h2 className="font-brand text-base font-semibold text-brand-primary mb-1">{tx('Email-marketing')}</h2>
        <p className="font-brand text-xs text-brand-primary/60 mb-4">{tx('Envía a tu herramienta de email-marketing los contactos que lo autoricen (formularios con la casilla de novedades, trámites y suscriptores del newsletter).')}</p>
        <IntegrationInstancesForm
          kind="marketing"
          apiBase="/api/admin/marketing-instances"
          addLabel="Agregar proveedor de email-marketing"
          emptyText="Aún no has conectado un proveedor de email-marketing."
          instances={instances}
          providers={publicProviders(MARKETING_PROVIDERS)}
          showEnv={false}
        />
      </section>
    </div>
  )
}
