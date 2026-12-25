/**
 * E29 · HU-530 · Búsqueda rápida del panel (Ctrl+K): pedidos por número,
 * clientes por correo o nombre y productos por nombre. Solo lectura, máx. 5 por
 * tipo, siempre acotada al tenant. Cada tipo se pide solo si el usuario tiene
 * acceso a esa sección.
 */
import type { Db } from '../client'
import { sanitizeSearchTerm } from './orders'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export interface QuickSearchResult {
  orders: Array<{ id: number; order_number: string; customer_name: string | null; status: string }>
  customers: Array<{ email: string; name: string | null }>
  products: Array<{ id: string; name: string }>
}

export const QUICK_SEARCH_LIMIT = 5

/** Término usable para la búsqueda (sin comodines ni separadores de PostgREST), o null si es muy corto. PURO. */
export function quickSearchTerm(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const q = sanitizeSearchTerm(raw).slice(0, 80)
  return q.length >= 2 ? q : null
}

export async function adminQuickSearch(
  db: Db, tenantId: string, raw: unknown,
  scope: { orders: boolean; customers: boolean; products: boolean },
): Promise<QuickSearchResult> {
  const out: QuickSearchResult = { orders: [], customers: [], products: [] }
  const q = quickSearchTerm(raw)
  if (!q) return out
  const like = `%${q}%`
  const rows = async <R>(p: Promise<{ data: unknown; error: unknown }>): Promise<R[]> => {
    try { const { data, error } = await p; return error ? [] : ((data ?? []) as R[]) } catch { return [] }
  }
  const [orders, customers, products] = await Promise.all([
    scope.orders
      ? rows<QuickSearchResult['orders'][number]>(t(db).from('orders').select('id, order_number, customer_name, status').eq('tenant_id', tenantId)
          .ilike('order_number', `%${q.replace(/^#/, '')}%`).order('created_at', { ascending: false }).limit(QUICK_SEARCH_LIMIT))
      : Promise.resolve([]),
    scope.customers && q.length >= 3
      ? rows<QuickSearchResult['customers'][number]>(t(db).from('customers').select('email, name').eq('tenant_id', tenantId)
          .or(`email.ilike.${like},name.ilike.${like}`).order('created_at', { ascending: false }).limit(QUICK_SEARCH_LIMIT))
      : Promise.resolve([]),
    scope.products
      ? rows<QuickSearchResult['products'][number]>(t(db).from('products').select('id, name').eq('tenant_id', tenantId)
          .ilike('name', like).order('name').limit(QUICK_SEARCH_LIMIT))
      : Promise.resolve([]),
  ])
  out.orders = orders; out.customers = customers.filter((c) => !!c.email && !c.email.endsWith('@anonimo.invalid')); out.products = products
  return out
}
