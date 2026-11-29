import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { listBundles, listActiveVariantOptions } from '@merkiai/database'
import { requireAdminDb } from '@/lib/admin-context'
import { userCanAccess } from '@/lib/roles'
import BundlesManager from './BundlesManager'
import { getAdminTx } from '@/lib/ui-locale'

export const metadata: Metadata = { title: 'Bundles' }
export const dynamic = 'force-dynamic'

/**
 * HU-168 · Bundles / kits de producto. Definición (componentes + precio) desde
 * el admin. La compra en el storefront y el descuento de stock por componente
 * es la Fase 2. Gated por la sección "productos".
 */
export default async function BundlesPage() {
  const tx = await getAdminTx()
  const { adminUser, db } = await requireAdminDb()
  if (!userCanAccess(adminUser, 'productos')) redirect('/no-autorizado')

  const [bundles, variants] = await Promise.all([
    listBundles(db),
    listActiveVariantOptions(db, 500),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        title={tx("Bundles / kits")}
        description="Vende varios productos como un paquete con precio propio. El stock se descuenta por componente al comprar (próximamente en la tienda)."
      />
      <BundlesManager initial={bundles} variants={variants} />
    </div>
  )
}
