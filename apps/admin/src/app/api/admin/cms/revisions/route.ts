/**
 * HU-127 · Historial de versiones de páginas.
 *   GET  ?page_key=home        → revisiones de la página (más recientes primero)
 *   POST { revision_id }       → restaura la página a esa revisión
 * Acotado por rol (contenido) + RLS del tenant (getAdminDb).
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { userCanAccess } from '@/lib/roles'
import { listPageRevisions, restorePageRevision, logAudit } from '@merkiai/database'

async function guard() {
  const user = await getAdminUser()
  if (!user || !userCanAccess(user, 'contenido')) return { user: null, res: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) }
  return { user, res: null }
}

export async function GET(req: NextRequest) {
  const { user, res } = await guard()
  if (!user) return res
  const pageKey = new URL(req.url).searchParams.get('page_key')?.trim()
  if (!pageKey) return NextResponse.json({ error: 'page_key requerido' }, { status: 400 })
  const revisions = await listPageRevisions(getAdminDb(user.tenantId), pageKey)
  return NextResponse.json({ revisions })
}

export async function POST(req: NextRequest) {
  const { user, res } = await guard()
  if (!user) return res
  const body = await req.json().catch(() => ({}))
  const revisionId = Number(body.revision_id)
  if (!Number.isInteger(revisionId) || revisionId <= 0) return NextResponse.json({ error: 'revision_id inválido' }, { status: 400 })
  const db = getAdminDb(user.tenantId)
  const r = await restorePageRevision(db, user.tenantId, revisionId, user.email)
  if (!r.ok) return NextResponse.json({ error: r.error ?? 'No se pudo restaurar' }, { status: r.error === 'Revisión no encontrada' ? 404 : 500 })
  await logAudit(db, { tenantId: user.tenantId, actorEmail: user.email, actorRole: user.role, action: 'cms.page.restore', entity: 'content_revision', entityId: revisionId, summary: 'Página restaurada a una versión anterior' })
  return NextResponse.json({ ok: true })
}
