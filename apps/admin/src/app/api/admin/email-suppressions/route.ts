/**
 * /api/admin/email-suppressions — HU-161 · lista de supresión de correo de la tienda.
 *   GET    ?q=           → direcciones suprimidas (rebote duro, queja o manual)
 *   POST   { email }     → suprime manualmente (p. ej. «no me escriban más»)
 *   DELETE ?id=          → vuelve a permitir la dirección (p. ej. el buzón ya existe)
 * Solo quien administra datos; altas y bajas quedan en Auditoría.
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { userCanManageData } from '@/lib/roles'
import { listSuppressions, addSuppression, removeSuppression, normalizeSuppressedEmail, logAudit } from '@merkiai/database'

export const dynamic = 'force-dynamic'

async function guard() {
  const user = await getAdminUser()
  if (!user) return { error: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) }
  if (!userCanManageData(user)) return { error: NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 }) }
  return { user, db: getAdminDb(user.tenantId) }
}

export async function GET(req: NextRequest) {
  const g = await guard()
  if ('error' in g) return g.error
  return NextResponse.json(await listSuppressions(g.db, g.user.tenantId, { q: req.nextUrl.searchParams.get('q') ?? '' }))
}

export async function POST(req: NextRequest) {
  const g = await guard()
  if ('error' in g) return g.error
  const b = ((await req.json().catch(() => null)) ?? {}) as { email?: unknown }
  const email = normalizeSuppressedEmail(b.email)
  if (!email) return NextResponse.json({ error: 'Correo inválido.' }, { status: 400 })
  try {
    await addSuppression(g.db, g.user.tenantId, { email, reason: 'manual', source: 'manual', detail: `Agregado por ${g.user.email}` })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 })
  }
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'email.suppress', entity: 'email_suppression', entityId: email, summary: `Correo suprimido: ${email}` }).catch(() => undefined)
  return NextResponse.json({ ok: true }, { status: 201 })
}

export async function DELETE(req: NextRequest) {
  const g = await guard()
  if ('error' in g) return g.error
  const id = Number(req.nextUrl.searchParams.get('id'))
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Dirección inválida' }, { status: 400 })
  try {
    await removeSuppression(g.db, g.user.tenantId, id)
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 })
  }
  await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'email.unsuppress', entity: 'email_suppression', entityId: id, summary: 'Dirección permitida de nuevo' }).catch(() => undefined)
  return NextResponse.json({ ok: true })
}
