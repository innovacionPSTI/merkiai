/**
 * Cliente de datos **de máquina, acotado por tenant vía RLS** (HU-227).
 *
 * Para las "islas" del storefront que NO tienen sesión de usuario (webhooks,
 * reconcile, endpoints públicos que tocan datos del tenant) pero SÍ conocen el
 * tenant (por `order.tenant_id` o por host). Reemplaza a `createServerClient()`
 * (service-role, que OMITE RLS → sin red de seguridad): acuña un JWT con
 * `role: 'authenticated'`, el claim `tenant_id` y `is_admin: true` (máquina), de
 * modo que las políticas RLS `*_admin_all` acotan CRUD a SU tenant. Así, aunque
 * se olvide un `.eq('tenant_id')`, el motor bloquea el cruce (fail-safe).
 *
 * El JWT se firma **solo en el servidor** y nunca se expone al cliente.
 * HU-438 · Pasa por la fábrica única de conexiones: un tenant **dedicado** se
 * enruta a su BD en el primer request (resuelto por tenantId vía control plane).
 *
 * Fail-closed: exige `SUPABASE_JWT_SECRET`; si falta, lanza (no degrada a
 * service-role).
 */
import { createRoutedTenantClient, tenantSigningKeyFromEnv } from '@merkiai/tenancy'
import type { Database } from '@merkiai/database/types'
import { getDbTargetResolver, sharedTarget } from './db-target'
import './email-fallback'

export function getMachineDb(tenantId: string, machineId = 'web-machine') {
  const secret = tenantSigningKeyFromEnv(process.env)
  if (!secret) {
    throw new Error('[web] SUPABASE_JWT_PRIVATE_KEY o SUPABASE_JWT_SECRET requerido: las islas usan RLS por tenant (sin service-role).')
  }
  if (!tenantId) {
    throw new Error('[web] getMachineDb requiere tenantId (de order.tenant_id o del host).')
  }
  return createRoutedTenantClient<Database>({
    shared: sharedTarget(secret),
    tenantId,
    userId: machineId,
    role: 'authenticated',
    claims: { is_admin: true },
    resolveTarget: getDbTargetResolver(),
  })
}
