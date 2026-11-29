import { notFound, redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { getRequestDetail } from '@merkiai/database'
import { FEATURES } from '@merkiai/tenancy'
import { verticalAccess } from '@/lib/vertical-gate'
import RequestDetail from './RequestDetail'

export const metadata: Metadata = { title: 'Solicitud' }
export const dynamic = 'force-dynamic'

export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const g = await verticalAccess('clientes', FEATURES.REQUESTS)
  if (!g) redirect('/no-autorizado')
  const detail = await getRequestDetail(g.db, Number((await params).id))
  if (!detail || !detail.type) notFound()
  return <RequestDetail detail={{ ...detail, type: detail.type }} />
}
