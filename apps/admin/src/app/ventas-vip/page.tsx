import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { listSegments, listCampaigns, listActiveProductOptions, listCategoryOptions, topUpAllSeries, listCampaignTemplates, vipRecurrenceSupported } from '@merkiai/database'
import { requireAdminDb } from '@/lib/admin-context'
import { getTenantEntitlements, resolveFeature, FEATURES } from '@/lib/entitlements'
import { userCanAccess } from '@/lib/roles'
import VipManager from './VipManager'
import { getAdminTx } from '@/lib/ui-locale'

export const metadata: Metadata = { title: 'Ventas VIP' }
export const dynamic = 'force-dynamic'

/**
 * HU-288/289 · Club VIP. Segmentos de clientes + campañas de acceso anticipado.
 * Gated por la sección "ventas_vip" (rol) y el entitlement `vip_early_access`
 * (plan). El entitlement falla-abierto cuando no hay control plane configurado
 * (consistente con el resto del admin: los límites/planes son regla de negocio,
 * no frontera de seguridad; la RLS sí aísla los datos por tenant).
 */
export default async function VentasVipPage() {
  const tx = await getAdminTx()
  const { adminUser, db } = await requireAdminDb()
  if (!userCanAccess(adminUser, 'ventas_vip')) redirect('/no-autorizado')

  const { entitlements } = await getTenantEntitlements(adminUser.tenantId).catch(() => ({ entitlements: null }))
  const vipEnabled = entitlements == null ? true : resolveFeature(entitlements, FEATURES.VIP_EARLY_ACCESS)
  if (!vipEnabled) redirect('/no-autorizado')

  // HU-296 · genera las próximas ocurrencias de las series recurrentes (sin cron).
  const recurrenceSupported = await vipRecurrenceSupported(db)
  if (recurrenceSupported) await topUpAllSeries(db, adminUser.tenantId).catch(() => 0)

  const [segments, campaigns, products, categories, templates] = await Promise.all([
    listSegments(db),
    listCampaigns(db),
    listActiveProductOptions(db),
    listCategoryOptions(db),
    recurrenceSupported ? listCampaignTemplates(db) : Promise.resolve([]),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        title={tx("Ventas VIP")}
        description="Segmenta a tus clientes y abre ventas exclusivas por tiempo limitado (acceso anticipado)."
      />
      <VipManager
        initialSegments={segments}
        initialCampaigns={campaigns}
        products={products}
        categories={categories}
        recurrenceSupported={recurrenceSupported}
        initialTemplates={templates}
      />
    </div>
  )
}
