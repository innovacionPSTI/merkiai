/**
 * Cliente de datos del panel admin **acotado por tenant vía RLS** (HU-158 · Etapa 2).
 *
 * Reemplaza a `createServerClient()` (service-role, que OMITE RLS → fuga
 * cross-tenant). Acuña un JWT con `role: 'authenticated'`, el claim `tenant_id`
 * del tenant que administra el usuario y `is_admin: true`, de modo que las
 * políticas RLS `*_admin_all` (ver `e17/09_rls_admin.sql`) le dan CRUD completo
 * SOLO sobre las filas de SU tenant.
 *
 * HU-438 · Pasa por la fábrica única de conexiones: si el tenant es **dedicado**,
 * el cliente se enruta a su BD (url, anon key y JWT secret propios) en el primer
 * request; si es compartido, se comporta igual que antes. La firma no cambia.
 *
 * Fail-closed: exige `SUPABASE_JWT_SECRET`; si falta, lanza (no degrada a
 * service-role). Requiere en el entorno del admin: `SUPABASE_JWT_SECRET`,
 * `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
 */
import { createRoutedTenantClient, tenantSigningKeyFromEnv } from '@merkiai/tenancy'
import type { Database } from '@merkiai/database'
import { getDbTargetResolver } from './db-target'
import './email-fallback'

export function getAdminDb(tenantId: string, adminUserId = 'admin-panel') {
  const secret = tenantSigningKeyFromEnv(process.env)
  if (!secret) {
    throw new Error('[admin] SUPABASE_JWT_PRIVATE_KEY o SUPABASE_JWT_SECRET requerido: el panel usa RLS por tenant (sin service-role).')
  }
  if (!tenantId) {
    throw new Error('[admin] getAdminDb requiere tenantId (de getAdminUser).')
  }
  return createRoutedTenantClient<Database>({
    shared: {
      url: process.env.NEXT_PUBLIC_SUPABASE_URL!,
      anonKey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
      jwtSecret: secret,
    },
    tenantId,
    userId: adminUserId,
    role: 'authenticated',
    claims: { is_admin: true },
    resolveTarget: getDbTargetResolver(),
  })
}
