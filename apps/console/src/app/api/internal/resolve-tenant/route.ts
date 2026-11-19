/**
 * API interna del control plane: resolución host → tenant (E17 · HU-157).
 *
 * Lee el registro `tenants` de la BD de PLATAFORMA (service-role) y devuelve el
 * tenant asociado a un host (dominio propio o subdominio). La consume el plano
 * de tienda (`apps/web`) para desenganchar `getTenantDb` del tenant por defecto,
 * sin darle a web acceso directo a la BD de plataforma.
 *
 * Seguridad: endpoint SOLO interno. Requiere el header `x-internal-secret` =
 * `INTERNAL_API_SECRET`. No exponer públicamente.
 */
import { NextRequest, NextResponse } from 'next/server'
import { platformDb } from '@/lib/platform-db'
import { hasInternalSecret } from '@/lib/auth'
import { normalizeHost, isValidHost } from '@/lib/validation'
import { resolveDedicatedTarget } from '@/lib/dedicated-target'
import { findTenantIdByActiveCustomDomain, getTenant, findTenantByHostColumns, getActivePrimaryCustomDomain, getPlanRow } from '@merkiai/database/platform/tenants'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  if (!hasInternalSecret(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  const host = normalizeHost(req.nextUrl.searchParams.get('host') ?? '')
  if (!host) return NextResponse.json({ error: 'host requerido' }, { status: 400 })
  // Seguridad: charset estricto de hostname → evita inyección en el filtro PostgREST.
  if (!isValidHost(host)) {
    return NextResponse.json({ error: 'host inválido' }, { status: 400 })
  }
  // `www.` es un alias del apex: www.merkiai.com debe resolver al tenant cuyo
  // primary_domain es merkiai.com (y viceversa). El subdominio de plataforma se
  // toma de la primera etiqueta, salvo que sea 'www' (que no es un subdominio).
  const bareHost = host.replace(/^www\./, '')
  const firstLabel = host.split('.')[0]

  const db = platformDb()

  // 1) HU-279: dominio propio ACTIVO en tenant_custom_domains (multi-dominio).
  //    Cualquier dominio 'active' resuelve al tenant; se guardan sin 'www.'.
  //    Defensivo: si la tabla no existe aún (pre-migración), se ignora y se usa
  //    el fallback por columnas de `tenants`.
  let tenantId: string | null = null
  try {
    tenantId = await findTenantIdByActiveCustomDomain(db, [host, bareHost])
  } catch { /* tabla ausente → fallback */ }

  // 2) Fallback/legacy: columnas de `tenants` (primary_domain / subdomain).
  let tenant: { id: string; subdomain: string | null; primary_domain: string | null; db_ref: string | null; plan: string; status: string } | null = null
  if (tenantId) {
    const { data } = await getTenant(db, tenantId, 'id, subdomain, primary_domain, db_ref, plan, status')
    tenant = data ?? null
  } else {
    const { data, error } = await findTenantByHostColumns(db, { host, bareHost, firstLabel }, 'id, subdomain, primary_domain, db_ref, plan, status')
    if (error) return NextResponse.json({ error: 'lookup_failed' }, { status: 502 })
    tenant = data ?? null
  }

  if (!tenant) return NextResponse.json({ error: 'not_found' }, { status: 404 })

  // Dominio canónico: el PRIMARIO activo de la tabla si existe; si no, la columna.
  let primaryDomain = tenant.primary_domain
  try {
    const primary = await getActivePrimaryCustomDomain(db, tenant.id)
    if (primary) primaryDomain = primary
  } catch { /* tabla ausente → columna */ }

  // Entitlements del plan (HU-173): features/limits para gating en el plano de tienda.
  const plan = await getPlanRow(db, tenant.plan)

  // HU-362 · destino dedicado resuelto (si el tenant no está en el compartido).
  // Centraliza el acceso a AWS KMS en el control plane: web/admin reciben el
  // DbTarget ya resuelto y no manejan llaves de AWS. Fail-closed: si el tenant
  // es dedicado pero no se puede resolver su destino, 503 (no caer al compartido).
  let dedicatedTarget: Awaited<ReturnType<typeof resolveDedicatedTarget>> | undefined
  if (tenant.db_ref && tenant.db_ref !== 'shared') {
    try {
      dedicatedTarget = await resolveDedicatedTarget(db, tenant.id, tenant.db_ref)
    } catch (e) {
      return NextResponse.json(
        { error: 'dedicated_resolve_failed', detail: e instanceof Error ? e.message : 'error' },
        { status: 503 },
      )
    }
  }

  return NextResponse.json({
    tenantId: tenant.id,
    subdomain: tenant.subdomain,
    primaryDomain,
    dbRef: tenant.db_ref,
    plan: tenant.plan,
    status: tenant.status,
    entitlements: { features: plan?.features ?? {}, limits: plan?.limits ?? {}, roleAccess: plan?.role_access ?? {} },
    ...(dedicatedTarget ? { dedicatedTarget } : {}),
  })
}
