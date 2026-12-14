/**
 * /api/admin/cms/[resource]
 *
 * Endpoint CMS unificado — modelo post-migración 19.
 *
 * Recursos disponibles:
 *   pages    → tabla pages         (pk = key)
 *   sections → tabla page_sections (pk = id, filter = page_key)
 *   items    → tabla section_items (pk = id, filter = section_id)
 */

import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { validateSectionPayload, validateItemByItemType } from '@/lib/section-validation'
import { getTenantEntitlements, enforceLimit, EntitlementError, LIMITS, FEATURES, featureDeniedMessage } from '@/lib/entitlements'
import { recordPageRevision, resolveRevisionPage, type RevisionTarget } from '@/lib/page-revisions'
import { scopeOf, guardPage, guardPublish } from '@/lib/subportal-scope'
import { requestPageReview, pageSubportal } from '@merkiai/database'
import { seedDefaultFormFields } from '@merkiai/database'
import { listCmsRows, countTenantPages, insertCmsRow, getCmsNodeType, getCmsPage, updateCmsRow, deleteCmsRow, normalizeSchedule, type SchedulablePage } from '@merkiai/database'
import { withStorefrontPurge } from '@/lib/cdn'

/** HU-359 · tipos de bloque cuya creación depende de una capacidad del plan. */
const SECTION_FEATURE: Record<string, string> = {
  partial_ref: FEATURES.GLOBAL_PARTIALS,
  collection_list: FEATURES.DYNAMIC_LIST,
}

/** HU-127 · página afectada por una fila del CMS (para el historial). */
function revisionTarget(resource: string, row: Record<string, unknown> | null | undefined, pk: unknown): RevisionTarget {
  if (resource === 'pages') return { pageKey: String((row?.key as string | undefined) ?? pk ?? '') || null }
  if (resource === 'sections') return row?.page_key ? { pageKey: row.page_key as string } : { sectionId: Number(pk) || null }
  if (resource === 'items') return row?.section_id ? { sectionId: Number(row.section_id) } : { itemId: Number(pk) || null }
  return {}
}

// ── Tipo de tabla CMS reconocida ─────────────────────────────────────────────
// Note: section_settings and banners were dropped in migration 19 (unified CMS)
type CmsTable = 'pages' | 'page_sections' | 'section_items'

interface ResourceConfig {
  table: CmsTable
  /** Campo que actúa como clave primaria para PATCH y DELETE */
  pk: 'key' | 'id'
  /** Campos requeridos en POST */
  required: string[]
  /** Parámetro GET que filtra los resultados (opcional) */
  filterParam?: string
  /** Columna de la tabla que se filtra */
  filterField?: string
  /** Si true, el pk en DELETE/PATCH se convierte a número */
  pkNumeric?: boolean
}

const RESOURCES: Record<string, ResourceConfig> = {
  pages: {
    table: 'pages',
    pk: 'key',
    required: ['key', 'label', 'slug'],
  },
  sections: {
    table: 'page_sections',
    pk: 'id',
    pkNumeric: true,
    required: ['page_key', 'section_type'],
    filterParam: 'page_key',
    filterField: 'page_key',
  },
  items: {
    table: 'section_items',
    pk: 'id',
    pkNumeric: true,
    required: ['section_id'],
    filterParam: 'section_id',
    filterField: 'section_id',
  },
  // 'section-settings' removed — section_settings table dropped in migration 19
}

// ── Auth helper ───────────────────────────────────────────────────────────────

async function requireAdmin() {
  const adminUser = await getAdminUser()
  if (!adminUser) return { adminUser: null, error: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) }
  return { adminUser, error: null }
}

// ── Params type ───────────────────────────────────────────────────────────────

type RouteParams = { params: Promise<{ resource: string }> }

// ── GET ───────────────────────────────────────────────────────────────────────

export async function GET(req: NextRequest, { params }: RouteParams) {
  const { adminUser, error: authError } = await requireAdmin()
  if (authError) return authError

  const { resource } = await params
  const config = RESOURCES[resource]
  if (!config) {
    return NextResponse.json({ error: `Recurso desconocido: ${resource}` }, { status: 404 })
  }

  const supabase = getAdminDb(adminUser!.tenantId)
  let filter: { field: string; value: string | number } | undefined
  if (config.filterParam && config.filterField) {
    const filterValue = new URL(req.url).searchParams.get(config.filterParam)
    if (filterValue) {
      const value = config.pkNumeric && config.filterParam === 'section_id'
        ? Number(filterValue)
        : filterValue
      filter = { field: config.filterField, value }
    }
  }

  const { data, error } = await listCmsRows(supabase, config.table, filter)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  // E23 · HU-341 · el editor de sub-portal solo lista las páginas de su ámbito.
  if (resource === 'pages') {
    const scope = await scopeOf(supabase, adminUser!)
    if (scope) return NextResponse.json(((data ?? []) as Array<{ subportal_key?: string | null }>).filter((p) => !!p.subportal_key && scope.includes(p.subportal_key)))
  }
  return NextResponse.json(data ?? [])
}

// ── POST ──────────────────────────────────────────────────────────────────────

async function handlePOST(req: NextRequest, { params }: RouteParams) {
  const { adminUser, error: authError } = await requireAdmin()
  if (authError) return authError

  const { resource } = await params
  const config = RESOURCES[resource]
  if (!config) {
    return NextResponse.json({ error: `Recurso desconocido: ${resource}` }, { status: 404 })
  }

  const body = await req.json()

  // Validar campos requeridos
  const missing = config.required.filter((f) => body[f] === undefined || body[f] === null || body[f] === '')
  if (missing.length > 0) {
    return NextResponse.json({ error: `Campos requeridos: ${missing.join(', ')}` }, { status: 400 })
  }

  // HU-359 · bloques que el plan puede apagar: partials globales y listado dinámico.
  if (resource === 'sections' && typeof body.section_type === 'string') {
    const gated = SECTION_FEATURE[body.section_type]
    const denied = gated ? await featureDeniedMessage(adminUser!.tenantId, gated) : null
    if (denied) return NextResponse.json({ error: denied, code: 'feature', key: gated }, { status: 403 })
  }

  // HU-218.4: valida los campos de la sección contra el contrato del bloque.
  if (resource === 'sections' && typeof body.section_type === 'string') {
    const v = validateSectionPayload(body.section_type, body)
    if (!v.ok) return NextResponse.json({ error: 'Datos inválidos', details: v.errors }, { status: 422 })
  }
  // HU-218.3b: valida los campos del ítem contra el contrato (por item_type).
  if (resource === 'items' && typeof body.item_type === 'string') {
    const v = validateItemByItemType(body.item_type, body)
    if (!v.ok) return NextResponse.json({ error: 'Datos inválidos', details: v.errors }, { status: 422 })
  }

  const now = new Date().toISOString()
  const supabase = getAdminDb(adminUser!.tenantId)

  // E23 · HU-341 · alcance del editor de sub-portal: páginas nuevas solo en su
  // ámbito; bloques e ítems solo en páginas de su ámbito.
  const scope = await scopeOf(supabase, adminUser!)
  if (scope) {
    const denied = resource === 'pages'
      ? (await guardPage(supabase, adminUser!, scope, null, typeof body.subportal_key === 'string' ? body.subportal_key : null))
        ?? (body.enabled === true ? await guardPublish(supabase, adminUser!, scope, body.subportal_key) : null)
      : await guardPage(supabase, adminUser!, scope, await resolveRevisionPage(supabase, revisionTarget(resource, body, null)))
    if (denied) return denied
    if (resource !== 'pages') {
      const pk = await resolveRevisionPage(supabase, revisionTarget(resource, body, null))
      const page = pk ? await pageSubportal(supabase, adminUser!.tenantId, pk) : null
      if (page?.enabled && await guardPublish(supabase, adminUser!, scope, page.subportalKey)) {
        return NextResponse.json({ error: 'La página está publicada y este sub-portal publica con aprobación: pásala a borrador para editarla y envíala de nuevo a aprobación.', code: 'approval_required' }, { status: 403 })
      }
    }
  }

  // HU-359 · límite de páginas por plan (regla de negocio, fail-open: sin
  // control-plane/entitlements no bloquea). Aplica al alta de páginas, sea desde
  // el Constructor o desde Contenido (mismo endpoint).
  if (resource === 'pages') {
    const { entitlements } = await getTenantEntitlements(adminUser!.tenantId)
    if (entitlements) {
      const count = await countTenantPages(supabase, adminUser!.tenantId)
      try {
        enforceLimit(entitlements, LIMITS.MAX_PAGES, count)
      } catch (e) {
        if (e instanceof EntitlementError) {
          return NextResponse.json({ error: e.message, code: e.code, key: e.key }, { status: 403 })
        }
        throw e
      }
    }
  }

  const { data, error } = await insertCmsRow(supabase, config.table, { ...body, tenant_id: adminUser!.tenantId, created_at: now, updated_at: now })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  // HU-320 · un formulario nuevo nace con campos básicos (Nombre, Correo, Teléfono, Mensaje).
  if (resource === 'sections' && body.section_type === 'form' && (data as { id?: number })?.id) {
    await seedDefaultFormFields(supabase, adminUser!.tenantId, Number((data as { id: number }).id)).catch(() => 0)
  }
  await recordPageRevision(supabase, adminUser!, revisionTarget(resource, data as Record<string, unknown>, null))
  return NextResponse.json(data, { status: 201 })
}

// ── PATCH ─────────────────────────────────────────────────────────────────────

async function handlePATCH(req: NextRequest, { params }: RouteParams) {
  const { adminUser, error: authError } = await requireAdmin()
  if (authError) return authError

  const { resource } = await params
  const config = RESOURCES[resource]
  if (!config) {
    return NextResponse.json({ error: `Recurso desconocido: ${resource}` }, { status: 404 })
  }

  const body = await req.json()
  const pkValue = body[config.pk]
  if (!pkValue && pkValue !== 0) {
    return NextResponse.json({ error: `Campo "${config.pk}" requerido` }, { status: 400 })
  }

  // Separar pk del payload
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { [config.pk]: _pk, ...fields } = body
  if (Object.keys(fields).length === 0) {
    return NextResponse.json({ error: 'Sin campos para actualizar' }, { status: 400 })
  }

  const resolvedPk = config.pkNumeric ? Number(pkValue) : pkValue
  const now = new Date().toISOString()
  const supabase = getAdminDb(adminUser!.tenantId)

  // E23 · HU-341 · alcance del editor y publicación con aprobación.
  const scope = await scopeOf(supabase, adminUser!)
  if (scope) {
    const pageKey = resource === 'pages' ? String(resolvedPk) : await resolveRevisionPage(supabase, revisionTarget(resource, null, resolvedPk))
    const denied = await guardPage(supabase, adminUser!, scope, pageKey, resource === 'pages' && 'subportal_key' in fields ? (fields.subportal_key as string | null) : undefined)
    if (denied) return denied
    if (pageKey) {
      const page = await pageSubportal(supabase, adminUser!.tenantId, pageKey)
      // «Enviar a aprobación»: única acción de publicación del editor en modo aprobación.
      if (resource === 'pages' && fields.review_requested === true) {
        await requestPageReview(supabase, adminUser!.tenantId, pageKey, adminUser!.email)
        return NextResponse.json({ ok: true, review_requested: true })
      }
      const publishing = resource === 'pages' && (fields.enabled === true || ('publish_at' in fields && fields.publish_at))
      // Una página publicada en modo aprobación no se edita en vivo: se pasa a borrador o se pide al administrador.
      const editingLive = resource !== 'pages' && page.enabled
      if (publishing || editingLive) {
        const pub = await guardPublish(supabase, adminUser!, scope, page.subportalKey)
        if (pub) return editingLive ? NextResponse.json({ error: 'La página está publicada y este sub-portal publica con aprobación: pásala a borrador para editarla y envíala de nuevo a aprobación.', code: 'approval_required' }, { status: 403 }) : pub
      }
    }
  }
  if (resource === 'pages') delete (fields as Record<string, unknown>).review_requested

  // HU-378 · ventana de publicación de la página: fechas válidas y fin > inicio.
  if (resource === 'pages' && ('publish_at' in fields || 'unpublish_at' in fields)) {
    const { data: current } = await getCmsPage(supabase, String(resolvedPk))
    const r = normalizeSchedule(fields, (current ?? {}) as SchedulablePage)
    if (!r.ok) {
      const msg = r.error === 'end_before_start' ? 'La fecha de fin debe ser posterior a la de inicio' : 'Fecha no válida'
      return NextResponse.json({ error: msg, code: r.error }, { status: 422 })
    }
    Object.assign(fields, r.value)
  }
  // HU-218.4: valida los campos contra el contrato del bloque. El PATCH no trae
  // section_type → se resuelve por id (acotado por RLS al tenant del admin).
  if (resource === 'sections') {
    const type = typeof fields.section_type === 'string'
      ? (fields.section_type as string)
      : await getCmsNodeType(supabase, 'sections', Number(resolvedPk))
    if (typeof type === 'string') {
      const v = validateSectionPayload(type, fields)
      if (!v.ok) return NextResponse.json({ error: 'Datos inválidos', details: v.errors }, { status: 422 })
    }
  }
  // HU-218.3b: ídem para ítems — item_type se resuelve por id si no viene.
  if (resource === 'items') {
    const itemType = typeof fields.item_type === 'string'
      ? (fields.item_type as string)
      : await getCmsNodeType(supabase, 'items', Number(resolvedPk))
    if (typeof itemType === 'string') {
      const v = validateItemByItemType(itemType, fields)
      if (!v.ok) return NextResponse.json({ error: 'Datos inválidos', details: v.errors }, { status: 422 })
    }
  }

  const { data, error } = await updateCmsRow(supabase, config.table, { field: config.pk, value: resolvedPk }, { ...fields, updated_at: now })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  await recordPageRevision(supabase, adminUser!, revisionTarget(resource, data as Record<string, unknown>, resolvedPk))
  return NextResponse.json(data)
}

// ── DELETE ────────────────────────────────────────────────────────────────────

async function handleDELETE(req: NextRequest, { params }: RouteParams) {
  const { adminUser, error: authError } = await requireAdmin()
  if (authError) return authError

  const { resource } = await params
  const config = RESOURCES[resource]
  if (!config) {
    return NextResponse.json({ error: `Recurso desconocido: ${resource}` }, { status: 404 })
  }

  const pkValue = new URL(req.url).searchParams.get(config.pk)
  if (!pkValue) {
    return NextResponse.json({ error: `Parámetro "${config.pk}" requerido` }, { status: 400 })
  }

  const resolvedPk = config.pkNumeric ? Number(pkValue) : pkValue
  const supabase = getAdminDb(adminUser!.tenantId)
  // E23 · HU-341 · el editor de sub-portal solo borra en su ámbito.
  const scope = await scopeOf(supabase, adminUser!)
  if (scope) {
    const pageKey = resource === 'pages' ? String(resolvedPk) : await resolveRevisionPage(supabase, revisionTarget(resource, null, resolvedPk))
    const denied = await guardPage(supabase, adminUser!, scope, pageKey)
    if (denied) return denied
  }
  // HU-127: la página se resuelve ANTES de borrar (después ya no existe la fila).
  const revisionPage = resource === 'pages' ? null : await resolveRevisionPage(supabase, revisionTarget(resource, null, resolvedPk))
  const { error } = await deleteCmsRow(supabase, config.table, { field: config.pk, value: resolvedPk })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (revisionPage) await recordPageRevision(supabase, adminUser!, { pageKey: revisionPage })
  return NextResponse.json({ ok: true })
}

// HU-515 · al publicar cambios se invalida el caché de borde del storefront.
export const POST = withStorefrontPurge(handlePOST)
export const PATCH = withStorefrontPurge(handlePATCH)
export const DELETE = withStorefrontPurge(handleDELETE)
