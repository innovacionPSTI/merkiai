import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { listSegments } from '@merkiai/database'
import { requireAdminDb } from '@/lib/admin-context'
import { userCanAccess } from '@/lib/roles'
import { getAdminTx } from '@/lib/ui-locale'
import SegmentosHub from './SegmentosHub'

export const metadata: Metadata = { title: 'Segmentos' }
export const dynamic = 'force-dynamic'

/**
 * Segmentos de clientes en una sola pantalla: manuales, por reglas (HU-288) y
 * por afinidad (HU-141). Los usan las campañas VIP, el boletín y las sugerencias
 * de audiencia (HU-295).
 */
export default async function SegmentosPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const tx = await getAdminTx()
  const { adminUser, db } = await requireAdminDb()
  const canClients = userCanAccess(adminUser, 'clientes')
  if (!canClients && !userCanAccess(adminUser, 'ventas_vip')) redirect('/no-autorizado')
  const segments = await listSegments(db).catch(() => [])
  const { tab } = await searchParams
  return (
    <div className="space-y-6">
      <PageHeader title={tx('Segmentos')} description={tx('Grupos de clientes para campañas, boletín y ventas VIP: créalos a mano, por reglas de compra o deja que el sistema proponga grupos por afinidad.')} />
      <SegmentosHub initial={segments as never} affinity={canClients} initialTab={tab === 'afinidad' && canClients ? 'afinidad' : 'mios'} />
    </div>
  )
}
