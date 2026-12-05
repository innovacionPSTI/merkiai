import { notFound, redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { getRequestType } from '@merkiai/database'
import { FEATURES } from '@merkiai/tenancy'
import { verticalAccess } from '@/lib/vertical-gate'
import TypeEditor from './TypeEditor'

export const metadata: Metadata = { title: 'Tipo de trámite' }
export const dynamic = 'force-dynamic'

export default async function TypePage({ params }: { params: Promise<{ id: string }> }) {
  const g = await verticalAccess('clientes', FEATURES.REQUESTS)
  if (!g) redirect('/no-autorizado')
  const type = await getRequestType(g.db, { id: Number((await params).id) })
  if (!type) notFound()
  return <TypeEditor initial={type} />
}
