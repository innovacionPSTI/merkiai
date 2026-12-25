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

export const metadata: Metadata = { title: 'Correo de la tienda · Configuración' }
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
        <PageHeader title={tx("Correo de la tienda")} description={tx("Tu cuenta de correo (Resend) o tu propio servidor SMTP para confirmaciones de pedido, newsletters y notificaciones. Solo uno activo a la vez.")} />
      </div>
      <IntegrationInstancesForm
        kind="email"
        apiBase="/api/admin/email-instances"
        addLabel="Agregar proveedor de correo"
        emptyText="Aún no has configurado tu correo. Conecta tu cuenta de Resend o tu servidor SMTP. Durante el periodo de prueba, los correos de pedidos salen con el remitente de la plataforma."
        instances={instances}
        providers={providers}
        showEnv={false}
      />
      {/* HU-175 · ADR-013 · dominio remitente de cada configuración (cuenta o servidor de la tienda). */}
      <EmailDomainCard instances={instances} />
    </div>
  )
}
