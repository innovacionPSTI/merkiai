import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { listPagesForBuilder, listPageRevisions } from '@merkiai/database'
import { requireAdminDb } from '@/lib/admin-context'
import { userCanAccess } from '@/lib/roles'
import { getAdminTx } from '@/lib/ui-locale'
import HistoryManager from './HistoryManager'

export const metadata: Metadata = { title: 'Historial de versiones' }
export const dynamic = 'force-dynamic'

/**
 * HU-127 · Historial de versiones de las páginas del CMS. Cada cambio guardado
 * (Constructor/Contenido) deja una revisión; desde aquí se restaura cualquiera.
 */
export default async function HistorialPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const tx = await getAdminTx()
  const { adminUser, db } = await requireAdminDb()
  if (!userCanAccess(adminUser, 'contenido')) redirect('/no-autorizado')

  const { page } = await searchParams
  const pages = (await listPagesForBuilder(db)).map((p) => ({ key: p.key as string, label: (p.label as string) || (p.key as string) }))
  const pageKey = pages.find((p) => p.key === page)?.key ?? pages.find((p) => p.key === 'home')?.key ?? pages[0]?.key ?? null
  // Sin migración e17/85 la consulta devuelve vacío: la página se muestra sin historial.
  const revisions = pageKey ? await listPageRevisions(db, pageKey).catch(() => []) : []

  return (
    <div className="space-y-6">
      <PageHeader
        title={tx('Historial de versiones')}
        description={tx('Cada cambio guardado en una página deja una versión. Restaura cualquiera sin perder el historial.')}
      />
      <HistoryManager key={pageKey ?? 'none'} pages={pages} pageKey={pageKey} initial={revisions} />
    </div>
  )
}
