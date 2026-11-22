/**
 * /api/admin/cms/draft — HU-128 v2 (editar en caliente)
 *
 * POST { resource: 'sections'|'items', id, action: 'save'|'publish'|'discard', patch? }
 *   • save    → fusiona `patch` en el overlay `draft` (no toca lo publicado).
 *   • publish → copia el overlay a las columnas en vivo y limpia el borrador.
 *   • discard → borra el overlay (draft = null).
 *
 * El público nunca ve el borrador; solo la vista previa (is_admin) lo fusiona.
 * Acotado por rol + RLS del tenant (getAdminDb).
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { recordPageRevision } from '@/lib/page-revisions'
import { userCanAccess } from '@/lib/roles'
import { saveSectionDraft, publishSectionDraft, discardSectionDraft, saveItemDraft, publishItemDraft, discardItemDraft, getCmsNodeType } from '@merkiai/database'
import { validateSectionPayload, validateItemByItemType } from '@/lib/section-validation'

export async function POST(req: NextRequest) {
  const adminUser = await getAdminUser()
  if (!adminUser || !userCanAccess(adminUser, 'contenido')) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }

  const body = await req.json().catch(() => ({}))
  const resource = body.resource as 'sections' | 'items'
  const id = Number(body.id)
  const action = body.action as 'save' | 'publish' | 'discard'
  const patch = (body.patch ?? {}) as Record<string, unknown>

  if (resource !== 'sections' && resource !== 'items') {
    return NextResponse.json({ error: 'resource inválido' }, { status: 400 })
  }
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'id inválido' }, { status: 400 })
  if (!['save', 'publish', 'discard'].includes(action)) {
    return NextResponse.json({ error: 'action inválida' }, { status: 400 })
  }

  const db = getAdminDb(adminUser.tenantId)

  try {
    if (resource === 'sections') {
      if (action === 'save') {
        // Valida el overlay contra el contrato del bloque (resuelve el tipo por id).
        const type = await getCmsNodeType(db, 'sections', id)
        if (typeof type === 'string') {
          const v = validateSectionPayload(type, patch)
          if (!v.ok) return NextResponse.json({ error: 'Datos inválidos', details: v.errors }, { status: 422 })
        }
        await saveSectionDraft(id, patch, db)
      } else if (action === 'publish') await publishSectionDraft(id, db)
      else await discardSectionDraft(id, db)
    } else {
      if (action === 'save') {
        const itemType = await getCmsNodeType(db, 'items', id)
        if (typeof itemType === 'string') {
          const v = validateItemByItemType(itemType, patch)
          if (!v.ok) return NextResponse.json({ error: 'Datos inválidos', details: v.errors }, { status: 422 })
        }
        await saveItemDraft(id, patch, db)
      } else if (action === 'publish') await publishItemDraft(id, db)
      else await discardItemDraft(id, db)
    }
    // HU-127: guardar/publicar/descartar borrador también cambia la foto de la página.
    await recordPageRevision(db, adminUser, resource === 'sections' ? { sectionId: id } : { itemId: id }, action === 'publish' ? 'publish' : 'edit')
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 })
  }
}
