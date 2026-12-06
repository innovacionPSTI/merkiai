/**
 * E25 · Cliente de datos de la caja: JWT de máquina con RLS por tenant
 * (`is_admin` acotado a SU tienda), sin service-role. Enruta tenants dedicados
 * a su BD vía el control plane (HU-438). Fail-closed sin llave de firma.
 */
import { createRoutedTenantClient, tenantSigningKeyFromEnv, createControlPlaneTargetResolver, resolveFeature, FEATURES, type TargetResolver, type PlanEntitlements } from '@merkiai/tenancy'
import type { Database } from '@merkiai/database'

let resolver: TargetResolver | null = null
function targetResolver(): TargetResolver {
  if (!resolver) resolver = createControlPlaneTargetResolver({ baseUrl: process.env.CONSOLE_URL || undefined, secret: process.env.INTERNAL_API_SECRET })
  return resolver
}

export function getPosDb(tenantId: string, machineId = 'pos') {
  const secret = tenantSigningKeyFromEnv(process.env)
  if (!secret) throw new Error('[pos] SUPABASE_JWT_PRIVATE_KEY o SUPABASE_JWT_SECRET requerido (RLS por tenant, sin service-role).')
  if (!tenantId) throw new Error('[pos] tenantId requerido')
  return createRoutedTenantClient<Database>({
    shared: { url: process.env.NEXT_PUBLIC_SUPABASE_URL!, anonKey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, jwtSecret: secret },
    tenantId, userId: machineId, role: 'authenticated', claims: { is_admin: true }, resolveTarget: targetResolver(),
  })
}

/** Plan del tenant (feature pos / pos_sala). Sin control plane: abierto (desarrollo). */
export async function tenantPosFeatures(tenantId: string): Promise<{ pos: boolean; dineIn: boolean; credit: boolean; status: string | null }> {
  const base = process.env.CONSOLE_URL, secret = process.env.INTERNAL_API_SECRET
  if (!base || !secret) return { pos: true, dineIn: true, credit: true, status: null }
  try {
    const res = await fetch(`${base.replace(/\/$/, '')}/api/internal/tenants/${tenantId}`, { headers: { 'x-internal-secret': secret }, cache: 'no-store' })
    if (!res.ok) return { pos: false, dineIn: false, credit: false, status: null }
    const d = await res.json() as { entitlements?: PlanEntitlements | null; status?: string }
    const ent = d.entitlements ?? null
    // Sin plan asignado (entorno de pruebas) no se bloquea; con plan, manda el plan.
    return { pos: ent ? resolveFeature(ent, FEATURES.POS) : true, dineIn: ent ? resolveFeature(ent, FEATURES.POS_DINEIN) : true, credit: ent ? resolveFeature(ent, FEATURES.RECEIVABLES) : true, status: d.status ?? null }
  } catch {
    // Sin control plane disponible no se bloquea una caja ya emparejada en plena operación.
    return { pos: true, dineIn: true, credit: true, status: null }
  }
}
