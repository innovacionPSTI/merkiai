import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { listRequestTypes, listRequests, listCertificates, REQUEST_TEMPLATES } from '@merkiai/database'
import { FEATURES } from '@merkiai/tenancy'
import { verticalAccess, lockedByPlan } from '@/lib/vertical-gate'
import { getAdminTx } from '@/lib/ui-locale'
import TramitesHub from './TramitesHub'
import FeatureLocked from '@/components/FeatureLocked'

export const metadata: Metadata = { title: 'Trámites' }
export const dynamic = 'force-dynamic'

/** HU-322/323 · Trámites: solicitudes recibidas, tipos de trámite y certificados emitidos. */
export default async function TramitesPage({ searchParams }: { searchParams: Promise<{ vista?: string; tipo?: string; estado?: string; q?: string }> }) {
  const tx = await getAdminTx()
  const g = await verticalAccess('clientes', FEATURES.REQUESTS)
  if (!g) {
    if (await lockedByPlan(FEATURES.REQUESTS)) return <FeatureLocked feature={FEATURES.REQUESTS} />
    redirect('/no-autorizado')
  }
  const sp = await searchParams
  const vista = sp.vista === 'tipos' || sp.vista === 'certificados' ? sp.vista : 'solicitudes'
  const { types, supported } = await listRequestTypes(g.db)
  const list = vista === 'solicitudes' && supported
    ? await listRequests(g.db, { typeId: Number(sp.tipo) || undefined, status: sp.estado || undefined, q: sp.q, limit: 100 })
    : { rows: [], total: 0 }
  const certs = vista === 'certificados' ? await listCertificates(g.db, { q: sp.q }) : { rows: [], supported: true }
  return (
    <div className="space-y-6">
      <PageHeader title={tx('Trámites')} description={tx('Solicitudes con estados, soportes y seguimiento: certificaciones, inscripciones, PQRS y más.')} />
      <TramitesHub
        vista={vista} supported={supported} types={types} requests={list.rows} total={list.total}
        certificates={certs.rows} templates={REQUEST_TEMPLATES.map((t) => ({ key: t.key, name: t.name, description: t.description }))}
        filters={{ tipo: sp.tipo ?? '', estado: sp.estado ?? '', q: sp.q ?? '' }}
      />
    </div>
  )
}
