/**
 * Helper de autenticación para el panel admin.
 *
 * Combina Stack Auth (identidad) con Supabase profiles (rol).
 * Stack Auth provee email; Supabase profiles provee el rol de admin.
 */

import { stackServerApp } from '@/stack'
import { createServerClient, listProfilesByEmail } from '@merkiai/database'
import type { AdminRole, AdminSection } from './roles'
import { isAdminRole, effectiveSections } from './roles'
import { getActiveTenantId } from './active-tenant'
import { getTenantEntitlements } from './entitlements'
import { mfaPending, parseMfaPolicy } from '@merkiai/tenancy'

export interface AdminUser {
  /** Email verificado en Stack Auth */
  email: string
  /** Nombre para mostrar (Stack Auth displayName o full_name en profiles) */
  displayName: string
  /** Rol asignado en Supabase profiles (para el tenant resuelto) */
  role: AdminRole
  /** Tenant que administra (HU-158): de su fila `profiles`. */
  tenantId: string
  /** true si el correo tiene perfil admin en >1 tenant y falta elegir cuál. */
  needsWorkspaceSelection: boolean
  /** HU-281 · Secciones efectivas (rol + matriz del plan). Fuente para los guards. */
  allowedSections: AdminSection[]
  /** HU-117 · la política exige 2FA y el usuario aún no lo activó. */
  mfaPending: boolean
}

/** Secciones efectivas del rol según la matriz del plan del tenant (HU-281). */
async function resolveAllowedSections(role: AdminRole, tenantId: string): Promise<AdminSection[]> {
  // Sin tocar seguridad: si no hay control plane o falla, caen los defaults del rol.
  const { entitlements } = await getTenantEntitlements(tenantId).catch(() => ({ entitlements: null }))
  return effectiveSections(role, entitlements?.roleAccess)
}

/**
 * Obtiene el usuario admin autenticado y **el tenant que administra** (HU-158).
 *
 * Resolución del tenant (decisión aprobada): desde `profiles.tenant_id`.
 *  - 0 perfiles admin → sin acceso (null).
 *  - 1 perfil admin → ese tenant.
 *  - >1 perfiles admin → el que coincida con la **cookie de tenant activo**; si
 *    ninguna coincide, `needsWorkspaceSelection=true` (el layout manda a
 *    `/seleccionar-tienda`).
 *
 * Ya NO traga el error de la consulta (antes: un email con perfiles en varios
 * tenants rompía `maybeSingle` en silencio → "Sin acceso" sin logs).
 */
export async function getAdminUser(opts: { allowMfaPending?: boolean } = {}): Promise<AdminUser | null> {
  const u = await resolveAdminUser()
  // HU-117 · sin 2FA (cuando la política lo exige) no hay acceso: solo el layout
  // lo pide con `allowMfaPending` para redirigir a la página de activación.
  if (u?.mfaPending && !opts.allowMfaPending) return null
  return u
}

async function resolveAdminUser(): Promise<AdminUser | null> {
  const user = await stackServerApp.getUser()
  if (!user?.primaryEmail) return null

  const supabase = createServerClient()
  const { data, error } = await listProfilesByEmail(user.primaryEmail, supabase)

  if (error) {
    console.error('[auth] getAdminUser: error consultando profiles:', error.message)
    return null
  }

  const adminProfiles = (data ?? []).filter((p) => isAdminRole(p.role))
  if (adminProfiles.length === 0) return null

  const activeTenantId = await getActiveTenantId()
  const byActive = adminProfiles.find((p) => p.tenant_id === activeTenantId)
  const chosen = byActive ?? (adminProfiles.length === 1 ? adminProfiles[0] : null)

  // >1 tenant y ninguno activo → hay que elegir workspace.
  if (!chosen) {
    const first = adminProfiles[0]
    return {
      email: user.primaryEmail,
      displayName: user.displayName ?? first.full_name ?? user.primaryEmail,
      role: first.role as AdminRole,
      tenantId: first.tenant_id,
      needsWorkspaceSelection: true,
      allowedSections: effectiveSections(first.role as AdminRole, null), // se recalcula al elegir workspace
      mfaPending: mfaPending({ enrolled: Boolean(user.isMultiFactorRequired), role: first.role, policy: parseMfaPolicy(process.env.ADMIN_REQUIRE_2FA) }),
    }
  }

  return {
    email: user.primaryEmail,
    displayName: user.displayName ?? chosen.full_name ?? user.primaryEmail,
    role: chosen.role as AdminRole,
    tenantId: chosen.tenant_id,
    needsWorkspaceSelection: false,
    allowedSections: await resolveAllowedSections(chosen.role as AdminRole, chosen.tenant_id),
    mfaPending: mfaPending({ enrolled: Boolean(user.isMultiFactorRequired), role: chosen.role, policy: parseMfaPolicy(process.env.ADMIN_REQUIRE_2FA) }),
  }
}
