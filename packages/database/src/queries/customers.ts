import { assignGuestOrdersToCustomer } from './orders'
import type { Db } from '../client'

export interface EnsureCustomerInput {
  /** ID del usuario en Stack Auth (`sub` del JWT). */
  stackUserId: string
  email: string
  name?: string | null
  /** Tenant activo (resuelto por host en el plano de tienda). Obligatorio. */
  tenantId: string
}

/**
 * Provisioning idempotente del `customer` de un usuario autenticado (HU-156 / E12).
 *
 * Resuelve/crea la fila en `customers` y devuelve su `id`, además de **reclamar
 * los pedidos de invitado** previos con el mismo email (backfill de
 * `orders.customer_id`). Debe ejecutarse con service-role (omite RLS): es el
 * puente que enlaza Stack Auth ↔ `customers` ↔ `orders`.
 *
 * Orden de resolución (dentro del tenant):
 *   1. por `stack_id` → ya vinculado.
 *   2. por `email` sin `stack_id` (cliente creado como invitado) → se le adjunta
 *      el `stack_id` (vincula la cuenta recién creada a su historial).
 *   3. si no existe → se inserta.
 */
export async function ensureCustomer(
  input: EnsureCustomerInput,
  db: Db,
): Promise<{ id: string; created?: boolean }> {
  const { stackUserId, email, name = null, tenantId } = input
  if (!stackUserId) throw new Error('[customers] stackUserId requerido')
  if (!email) throw new Error('[customers] email requerido')
  if (!tenantId) throw new Error('[customers] tenantId requerido')

  const sb = db

  // 1) ya vinculado por stack_id
  const byStack = await sb
    .from('customers').select('id')
    .eq('tenant_id', tenantId).eq('stack_id', stackUserId)
    .maybeSingle()
  if (byStack.data?.id) {
    await assignGuestOrdersToCustomer(db, tenantId, email, byStack.data.id)
    return { id: byStack.data.id }
  }

  // 2) existe por email (posible cliente-invitado) → adjuntar stack_id
  const byEmail = await sb
    .from('customers').select('id, stack_id')
    .eq('tenant_id', tenantId).eq('email', email)
    .maybeSingle()
  if (byEmail.data?.id) {
    if (!byEmail.data.stack_id) {
      await sb.from('customers')
        .update({ stack_id: stackUserId, ...(name ? { name } : {}) })
        .eq('id', byEmail.data.id)
    }
    await assignGuestOrdersToCustomer(db, tenantId, email, byEmail.data.id)
    return { id: byEmail.data.id }
  }

  // 3) crear
  const created = await sb
    .from('customers')
    .insert({ stack_id: stackUserId, email, name, tenant_id: tenantId })
    .select('id').single()

  if (created.error) {
    // Carrera: otro request lo creó entre el select y el insert → re-resolver.
    const retry = await sb
      .from('customers').select('id')
      .eq('tenant_id', tenantId).eq('stack_id', stackUserId)
      .maybeSingle()
    if (retry.data?.id) return { id: retry.data.id }
    throw created.error
  }

  await assignGuestOrdersToCustomer(db, tenantId, email, created.data.id)
  // HU-111 · `created` = primera vez que esta cuenta entra a la tienda (p. ej. con Google/Apple).
  return { id: created.data.id, created: true }
}

// ── HU-439 · búsquedas del cliente sin provisioning ──────────────────────────

/** Id del cliente vinculado a un usuario de Stack Auth (o `null`). */
export async function findCustomerIdByStackId(stackId: string, db: Db, tenantId?: string): Promise<string | null> {
  let q = db.from('customers').select('id').eq('stack_id', stackId)
  if (tenantId) q = q.eq('tenant_id', tenantId)
  const { data } = await q.maybeSingle()
  return (data?.id as string | undefined) ?? null
}

/** Id del cliente por email (o `null`). */
export async function findCustomerIdByEmail(email: string, db: Db, tenantId?: string): Promise<string | null> {
  let q = db.from('customers').select('id').eq('email', email)
  if (tenantId) q = q.eq('tenant_id', tenantId)
  const { data } = await q.maybeSingle()
  return (data?.id as string | undefined) ?? null
}

/** Por `stack_id` y, si no hay, por email (invitado que luego se registró). */
export async function findCustomerIdForUser(
  user: { stackId: string; email?: string | null },
  db: Db,
  tenantId?: string,
): Promise<string | null> {
  const byStack = await findCustomerIdByStackId(user.stackId, db, tenantId)
  if (byStack || !user.email) return byStack
  return findCustomerIdByEmail(user.email, db, tenantId)
}

export interface CustomerProfile { name: string | null; phone: string | null; email: string | null }

/** Nombre, teléfono y email del cliente (o `null`). */
export async function getCustomerProfile(customerId: string, db: Db): Promise<CustomerProfile | null> {
  const { data } = await db.from('customers').select('name, phone, email').eq('id', customerId).maybeSingle()
  return data ? { name: data.name ?? null, phone: data.phone ?? null, email: data.email ?? null } : null
}

/** Perfil del cliente del usuario (por stack_id y, si no, por email). */
export async function findCustomerProfileForUser(user: { stackId: string; email?: string | null }, db: Db): Promise<CustomerProfile | null> {
  const id = await findCustomerIdForUser(user, db)
  return id ? getCustomerProfile(id, db) : null
}

export async function updateCustomerProfile(
  customerId: string,
  patch: { name?: string; phone?: string },
  db: Db,
): Promise<{ error: { message: string } | null }> {
  const { error } = await db.from('customers').update({
    name: patch.name ?? undefined,
    phone: patch.phone ?? undefined,
    updated_at: new Date().toISOString(),
  }).eq('id', customerId)
  return { error }
}

/** Crea o actualiza el cliente por (tenant, email). Devuelve su id (o `null`). */
export async function upsertCustomerByEmail(
  tenantId: string,
  email: string,
  name: string | null,
  db: Db,
): Promise<{ id: string } | null> {
  const { data } = await db
    .from('customers')
    .upsert({ email, name, tenant_id: tenantId } as never, { onConflict: 'tenant_id,email' })
    .select('id')
    .single()
  return (data as { id: string } | null) ?? null
}

/** Cliente por email normalizado (id, nombre, email) o `null`. */
export async function findCustomerByEmail(email: string, db: Db): Promise<{ id: string; name: string | null; email: string } | null> {
  const { data } = await db.from('customers').select('id, name, email').eq('email', email.trim().toLowerCase()).maybeSingle()
  return (data as { id: string; name: string | null; email: string } | null) ?? null
}

/** Email y nombre de un cliente por id (o `null`). */
export async function getCustomerContact(id: string, db: Db): Promise<{ email: string | null; name: string | null } | null> {
  const { data } = await db.from('customers').select('email, name').eq('id', id).maybeSingle()
  return (data as { email: string | null; name: string | null } | null) ?? null
}

// ── HU-197 · API de escritura del dominio de clientes para otros dominios ────
// La caja (alta rápida con documento) y la cartera (contrapartes) ya no escriben
// `customers` directamente: usan estas dos funciones.

/** Actualiza campos de un cliente (acotado a la tienda si se indica). */
export async function patchCustomerRow(db: Db, id: string, patch: Record<string, unknown>, tenantId?: string): Promise<{ error: { message: string; code?: string } | null }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let q = (db as any).from('customers').update(patch).eq('id', id)
  if (tenantId) q = q.eq('tenant_id', tenantId)
  const { error } = await q
  return { error: error ?? null }
}

/** Crea un cliente y devuelve las columnas pedidas. */
export async function insertCustomerRow<T = Record<string, unknown>>(db: Db, row: Record<string, unknown>, columns = 'id'): Promise<{ data: T | null; error: { message: string; code?: string } | null }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (db as any).from('customers').insert(row).select(columns).single()
  return { data: (data as T) ?? null, error: error ?? null }
}
