import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { listFormSubmissions, listFormNames, type FormStatus } from '@merkiai/database'
import { requireAdminDb } from '@/lib/admin-context'
import { userCanAccess } from '@/lib/roles'
import { getAdminTx } from '@/lib/ui-locale'
import SubmissionsInbox from './SubmissionsInbox'

export const metadata: Metadata = { title: 'Formularios' }
export const dynamic = 'force-dynamic'

/** HU-321 · Bandeja de los envíos de los bloques de formulario del Constructor. */
export default async function FormulariosPage({ searchParams }: { searchParams: Promise<{ estado?: string; form?: string }> }) {
  const tx = await getAdminTx()
  const { adminUser, db } = await requireAdminDb()
  if (!userCanAccess(adminUser, 'clientes')) redirect('/no-autorizado')
  const sp = await searchParams
  const status = (['new', 'read', 'archived', 'all'].includes(sp.estado ?? '') ? sp.estado : undefined) as FormStatus | 'all' | undefined
  const [list, forms] = await Promise.all([
    listFormSubmissions(db, { status, formName: sp.form || undefined, limit: 50 }),
    listFormNames(db),
  ])
  return (
    <div className="space-y-6">
      <PageHeader
        title={tx('Formularios')}
        description={tx('Envíos de los formularios de tu sitio (contacto, cotizaciones, inscripciones). Agrega un formulario desde el Constructor con el bloque «Formulario».')}
      />
      <SubmissionsInbox initial={list.rows} total={list.total} supported={list.supported} forms={forms} status={status ?? 'inbox'} form={sp.form ?? ''} />
    </div>
  )
}
