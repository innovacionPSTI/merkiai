import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { listInstances, getProviderDef, EMAIL_PROVIDERS } from '@merkiai/database'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { userCanAccess } from '@/lib/roles'
import { maskInstance, publicProviders } from '@/lib/mask-instance'
import IntegrationInstancesForm from '../IntegrationInstancesForm'
import EmailDomainCard from './EmailDomainCard'
import { getAdminTx } from '@/lib/ui-locale'

export const metadata: Metadata = { title: 'Emails · Configuración' }
export const dynamic = 'force-dynamic'

export default async function ConfigEmailsPage() {
  const tx = await getAdminTx()
  const adminUser = await getAdminUser()
  if (!adminUser || !userCanAccess(adminUser, 'configuracion')) redirect('/no-autorizado')

  const fullAccess = adminUser.role === 'super_admin' || adminUser.role === 'admin'
  if (!fullAccess) redirect('/configuracion/general')

  const raw = await listInstances(getAdminDb(adminUser.tenantId), adminUser.tenantId, 'email').catch(() => [])
  const instances = raw.map((i) => maskInstance(i, getProviderDef('email', i.provider)))
  const providers = publicProviders(EMAIL_PROVIDERS)

  return (
    <div>
      <div className="mb-8">
        <PageHeader title={tx("Emails")} description={tx("Proveedor de correo para confirmaciones de pedido, newsletters y notificaciones transaccionales. Solo uno activo a la vez.")} />
      </div>
      <IntegrationInstancesForm
        kind="email"
        apiBase="/api/admin/email-instances"
        addLabel="Agregar proveedor de correo"
        emptyText="Aún no has configurado un proveedor de correo propio. Si la plataforma tiene correo configurado, tus correos salen con su remitente o con tu dominio verificado (abajo)."
        instances={instances}
        providers={providers}
        showEnv={false}
      />
      {/* HU-175 · dominio propio en la cuenta de la plataforma (solo si está configurada). */}
      <EmailDomainCard hasOwnProvider={raw.some((i) => i.enabled)} />
    </div>
  )
}
