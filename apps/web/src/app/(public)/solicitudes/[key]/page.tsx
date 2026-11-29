/**
 * HU-322 · Página pública para radicar un trámite (formulario definido en el panel).
 */
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { getRequestType, hasActiveMarketing } from '@merkiai/database'
import { getStoreContext } from '@/lib/store-context'
import { getMachineDb } from '@/lib/machine-db'
import RequestForm from '@/components/requests/RequestForm'

export const dynamic = 'force-dynamic'

async function load(key: string) {
  const ctx = await getStoreContext().catch(() => null)
  if (!ctx) return null
  const type = await getRequestType(getMachineDb(ctx.tenantId), { key }).catch(() => null)
  return type?.active ? type : null
}

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }): Promise<Metadata> {
  const type = await load((await params).key)
  return type ? { title: type.name, description: type.description ?? undefined } : {}
}

export default async function RequestPage({ params }: { params: Promise<{ key: string }> }) {
  const type = await load((await params).key)
  if (!type) notFound()
  const ctx = await getStoreContext().catch(() => null)
  const optIn = ctx ? await hasActiveMarketing(getMachineDb(ctx.tenantId), ctx.tenantId) : false
  return (
    <div className="bg-brand-cream min-h-screen pt-24 pb-16">
      <div className="max-w-2xl mx-auto px-4 sm:px-6">
        <h1 className="font-display text-brand-primary text-3xl lg:text-4xl mb-2">{type.name}</h1>
        {type.description && <p className="font-brand text-brand-primary/70 mb-8">{type.description}</p>}
        <RequestForm typeKey={type.key} fields={type.fields} typeName={type.name} marketingOptIn={optIn} />
      </div>
    </div>
  )
}
