/** HU-439 · Equipo del panel (profiles) y listados de clientes del admin. */
import type { PostgrestError } from '@supabase/supabase-js'
import type { Db } from '../client'

export interface TeamProfile { id: string; email: string | null; full_name: string | null; role: string; created_at: string }
const TEAM_COLS = 'id, email, full_name, role, created_at'

// ── equipo (profiles) ────────────────────────────────────────────────────────

export async function listTeamProfiles(db: Db, roles: string[]): Promise<{ data: TeamProfile[] | null; error: PostgrestError | null }> {
  const { data, error } = await db.from('profiles').select(TEAM_COLS).in('role', roles as never).order('created_at', { ascending: false })
  return { data: (data as unknown as TeamProfile[] | null) ?? null, error }
}

export async function findProfileRoleByEmail(email: string, db: Db): Promise<{ id: string; role: string } | null> {
  const { data } = await db.from('profiles').select('id, role').eq('email', email).maybeSingle()
  return (data as { id: string; role: string } | null) ?? null
}

export async function updateProfileNameByEmail(email: string, fullName: string | null, db: Db): Promise<{ data: TeamProfile | null; error: PostgrestError | null }> {
  const { data, error } = await db.from('profiles').update({ full_name: fullName }).eq('email', email).select(TEAM_COLS).single()
  return { data: (data as unknown as TeamProfile | null) ?? null, error }
}

export async function insertTeamProfile(
  row: { id: string; email: string; full_name: string | null; role: string; tenant_id: string; created_at: string },
  db: Db,
): Promise<{ data: TeamProfile | null; error: PostgrestError | null }> {
  const { data, error } = await db.from('profiles').insert(row as never).select(TEAM_COLS).single()
  return { data: (data as unknown as TeamProfile | null) ?? null, error }
}

export async function updateProfileRoleByEmail(email: string, role: string, db: Db): Promise<{ data: Record<string, unknown> | null; error: PostgrestError | null }> {
  const { data, error } = await db.from('profiles').update({ role } as never).eq('email', email).select().single()
  return { data: (data as unknown as Record<string, unknown> | null) ?? null, error }
}

export async function deleteProfileByEmail(email: string, db: Db): Promise<{ error: PostgrestError | null }> {
  const { error } = await db.from('profiles').delete().eq('email', email)
  return { error }
}

/** Emails de todo el equipo (para excluirlos del listado de clientes). */
export async function listProfileEmails(db: Db): Promise<string[]> {
  const { data } = await db.from('profiles').select('email')
  return ((data ?? []) as Array<{ email: string | null }>).map((p) => p.email).filter(Boolean) as string[]
}

// ── clientes ─────────────────────────────────────────────────────────────────

export async function listRegisteredCustomers(db: Db) {
  const { data } = await db.from('customers').select('id, email, name, phone, stack_id, created_at').order('created_at', { ascending: false })
  return data ?? []
}

/** Pedidos (contacto + total) para armar estadísticas por cliente. */
export async function listOrdersForCustomerStats(db: Db) {
  const { data } = await db.from('orders').select('customer_email, customer_name, customer_phone, total, currency, created_at').order('created_at', { ascending: false })
  return data ?? []
}

export async function getCustomerDetailByEmail(email: string, db: Db) {
  const { data } = await db.from('customers').select('id, name, email, phone, created_at').eq('email', email).maybeSingle()
  return data ?? null
}

export async function listOrdersByCustomerEmail(email: string, db: Db) {
  const { data } = await db
    .from('orders')
    .select('id, order_number, created_at, status, total, payment_status, items, currency')
    .eq('customer_email', email)
    .order('created_at', { ascending: false })
  return data ?? []
}

export async function listCustomerEmails(db: Db): Promise<Array<{ id: string; email: string }>> {
  const { data } = await db.from('customers').select('id, email')
  return (data ?? []) as Array<{ id: string; email: string }>
}

export async function insertCustomers(rows: Array<{ email: string; name: string | null; phone: string | null; tenant_id: string }>, db: Db): Promise<{ error: PostgrestError | null }> {
  const { error } = await db.from('customers').insert(rows as never)
  return { error }
}

export async function patchCustomer(id: string, patch: { name?: string | null; phone?: string | null }, db: Db): Promise<{ error: PostgrestError | null }> {
  const { error } = await db.from('customers').update(patch as never).eq('id', id)
  return { error }
}

// ── perfiles por tenant (alta de dueños desde el control plane) ──────────────

export async function findTenantProfile(db: Db, tenantId: string, email: string): Promise<{ id: string; role: string } | null> {
  const { data } = await db.from('profiles').select('id, role').eq('email', email).eq('tenant_id', tenantId).maybeSingle()
  return (data as { id: string; role: string } | null) ?? null
}

export async function updateTenantProfile(db: Db, tenantId: string, email: string, patch: { role: string; full_name?: string }): Promise<{ error: PostgrestError | null }> {
  const { error } = await db.from('profiles').update(patch as never).eq('email', email).eq('tenant_id', tenantId)
  return { error }
}

export async function insertProfile(
  row: { id: string; email: string; full_name: string | null; role: string; tenant_id: string; created_at: string },
  db: Db,
): Promise<{ error: PostgrestError | null }> {
  const { error } = await db.from('profiles').insert(row as never)
  return { error }
}

// ── identidad del operador (todas sus membresías) ────────────────────────────

/** Perfiles (rol, nombre, tenant) de un email en todas las tiendas. */
export async function listProfilesByEmail(email: string, db: Db): Promise<{ data: Array<{ role: string; full_name: string | null; tenant_id: string }> | null; error: PostgrestError | null }> {
  const { data, error } = await db.from('profiles').select('role, full_name, tenant_id').eq('email', email)
  return { data: (data as Array<{ role: string; full_name: string | null; tenant_id: string }> | null) ?? null, error }
}

/** Idioma del panel del usuario (o `null`). */
export async function getProfileUiLocale(email: string, db: Db): Promise<string | null> {
  const { data } = await db.from('profiles').select('ui_locale' as never).eq('email', email).not('ui_locale' as never, 'is', null).limit(1)
  return ((data?.[0] as { ui_locale?: string } | undefined)?.ui_locale) ?? null
}

/** Guarda el idioma del panel en todos los perfiles del email. */
export async function setProfilesUiLocale(email: string, locale: string, db: Db): Promise<void> {
  await db.from('profiles').update({ ui_locale: locale } as never).eq('email', email)
}
