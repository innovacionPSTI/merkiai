import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { listInstances, getProviderDef, MESSAGING_PROVIDERS } from '@merkiai/database'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { userCanAccess } from '@/lib/roles'
import { maskInstance, publicProviders } from '@/lib/mask-instance'
import IntegrationInstancesForm from '../IntegrationInstancesForm'
import { getAdminTx } from '@/lib/ui-locale'
import { getTenantEntitlements } from '@/lib/entitlements'
import { featureAllowed, FEATURES } from '@merkiai/tenancy'
import Link from 'next/link'

export const metadata: Metadata = { title: 'WhatsApp y SMS · Configuración' }
export const dynamic = 'force-dynamic'

/** E8 · HU-153 · avisos del pedido por WhatsApp / SMS. */
export default async function ConfigMessagingPage() {
  const tx = await getAdminTx()
  const adminUser = await getAdminUser()
  if (!adminUser || !userCanAccess(adminUser, 'configuracion')) redirect('/no-autorizado')
  if (adminUser.role !== 'super_admin' && adminUser.role !== 'admin') redirect('/configuracion/general')

  const { entitlements } = await getTenantEntitlements(adminUser.tenantId).catch(() => ({ entitlements: null }))
  if (!featureAllowed(entitlements, FEATURES.MESSAGING)) {
    return (
      <div className="space-y-6">
        <PageHeader title={tx('WhatsApp y SMS')} />
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          <p>{tx('Tu plan no incluye avisos por WhatsApp y SMS. Los correos del pedido se siguen enviando.')}</p>
          <Link href="/facturacion" className="mt-3 inline-block font-medium text-brand-primary hover:underline">{tx('Ver Mi plan Merkiai')}</Link>
        </div>
      </div>
    )
  }

  const db = getAdminDb(adminUser.tenantId)
  const raw = await listInstances(db, adminUser.tenantId, 'messaging').catch(() => [])
  const instances = raw.map((i) => maskInstance(i, getProviderDef('messaging', i.provider)))

  return (
    <div className="space-y-6">
      <PageHeader title={tx('WhatsApp y SMS')} description={tx('Avisos del pedido (pago recibido, enviado y entregado) por WhatsApp o SMS, solo a quien los autoriza en el checkout. El correo se sigue enviando igual.')} />
      <IntegrationInstancesForm
        kind="messaging"
        apiBase="/api/admin/messaging-instances"
        addLabel="Agregar canal de mensajería"
        emptyText="Aún no has conectado WhatsApp ni SMS."
        instances={instances}
        providers={publicProviders(MESSAGING_PROVIDERS)}
        showEnv={false}
      />
    </div>
  )
}
