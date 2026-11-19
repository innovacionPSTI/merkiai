/**
 * HU-439 · Direcciones del comprador (checkout y "Mis direcciones").
 *
 * Las funciones reciben `db` ya acotado por RLS (tenant + `sub` del comprador o
 * máquina del tenant). Devuelven `{ data, error }` cuando el llamador decide
 * qué hacer con el error; las de "mejor esfuerzo" no lanzan.
 */
import type { PostgrestError } from '@supabase/supabase-js'
import type { Db } from '../client'
import type { Database } from '../types'

type AddressRow = Database['public']['Tables']['customer_addresses']['Row']
type AddressInsert = Database['public']['Tables']['customer_addresses']['Insert']
type AddressUpdate = Database['public']['Tables']['customer_addresses']['Update']

export interface AddressResult<T> {
  data: T | null
  error: PostgrestError | null
}

/** Direcciones del cliente: la default primero y luego las más recientes. */
export async function listCustomerAddresses(
  customerId: string,
  db: Db,
  columns = '*',
): Promise<AddressResult<AddressRow[]>> {
  const { data, error } = await db
    .from('customer_addresses')
    .select(columns)
    .eq('customer_id', customerId)
    .order('is_default', { ascending: false })
    .order('created_at', { ascending: false })
  return { data: (data as unknown as AddressRow[] | null) ?? null, error }
}

/** Quita la marca de default a las direcciones del cliente. */
export async function clearDefaultAddress(customerId: string, db: Db): Promise<void> {
  await db.from('customer_addresses').update({ is_default: false }).eq('customer_id', customerId).eq('is_default', true)
}

export async function insertCustomerAddress(row: AddressInsert, db: Db): Promise<AddressResult<AddressRow>> {
  const { data, error } = await db.from('customer_addresses').insert(row).select().single()
  return { data: (data as AddressRow | null) ?? null, error }
}

/** `true` si la dirección existe y pertenece al cliente. */
export async function customerOwnsAddress(id: string, customerId: string, db: Db): Promise<boolean> {
  const { data } = await db.from('customer_addresses').select('id').eq('id', id).eq('customer_id', customerId).maybeSingle()
  return !!data
}

export async function updateCustomerAddress(id: string, patch: AddressUpdate, db: Db): Promise<AddressResult<AddressRow>> {
  const { data, error } = await db.from('customer_addresses').update(patch).eq('id', id).select().single()
  return { data: (data as AddressRow | null) ?? null, error }
}

export async function deleteCustomerAddress(id: string, customerId: string, db: Db): Promise<{ error: PostgrestError | null }> {
  const { error } = await db.from('customer_addresses').delete().eq('id', id).eq('customer_id', customerId)
  return { error }
}

export interface CheckoutAddressInput {
  name: string
  phone: string | null
  address: string
  city: string
  department: string | null
  postal_code: string | null
  country?: string
  neighborhood?: string | null
  phone_e164?: string | null
}

/**
 * Guarda la dirección del checkout en la libreta del cliente si no existe una
 * igual (dirección + ciudad). Será la default si el cliente aún no tiene una.
 * Devuelve `true` si insertó.
 */
export async function saveCheckoutAddressIfNew(
  customerId: string,
  tenantId: string,
  shipping: CheckoutAddressInput,
  db: Db,
): Promise<boolean> {
  const { data: existing } = await db
    .from('customer_addresses')
    .select('id')
    .eq('customer_id', customerId)
    .eq('address', shipping.address)
    .eq('city', shipping.city)
    .maybeSingle()
  if (existing) return false

  const { data: hasDefault } = await db
    .from('customer_addresses')
    .select('id')
    .eq('customer_id', customerId)
    .eq('is_default', true)
    .maybeSingle()

  await db.from('customer_addresses').insert({
    customer_id: customerId,
    full_name: shipping.name,
    phone: shipping.phone,
    address: shipping.address,
    city: shipping.city,
    department: shipping.department,
    postal_code: shipping.postal_code,
    // HU-468 · país, barrio/colonia y teléfono E.164 (CO por defecto).
    country: shipping.country ?? 'CO',
    neighborhood: shipping.neighborhood ?? null,
    phone_e164: shipping.phone_e164 ?? null,
    is_default: !hasDefault,
    tenant_id: tenantId,
  } as AddressInsert)
  return true
}
