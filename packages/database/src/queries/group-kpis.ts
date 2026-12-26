/**
 * E29 · HU-528 · Indicadores del inicio de cada grupo del menú (Ventas, Clientes,
 * Marketing, Inventario). Lectura transversal y acotada por tenant; cada
 * indicador que falle (tabla ausente, sin permiso) queda en `null` y no se muestra.
 */
import type { Db } from '../client'
import { sumByCurrency, type CurrencyAmount } from './market-pricing'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export type KpiGroup = 'ventas' | 'clientes' | 'marketing' | 'inventario'
export const KPI_GROUPS: KpiGroup[] = ['ventas', 'clientes', 'marketing', 'inventario']
export const isKpiGroup = (v: unknown): v is KpiGroup => typeof v === 'string' && (KPI_GROUPS as string[]).includes(v)

export interface GroupKpi { key: string; label: string; value: number | CurrencyAmount[] | null; href: string; tone?: 'warn' }

const count = async (p: Promise<{ count: number | null; error: unknown }>): Promise<number | null> => {
  try { const { count: c, error } = await p; return error ? null : (c ?? 0) } catch { return null }
}

export async function getGroupKpis(db: Db, tenantId: string, group: KpiGroup, opts: { now?: Date; lowStockThreshold?: number; receivables?: boolean } = {}): Promise<GroupKpi[]> {
  const now = opts.now ?? new Date()
  const startOfDay = new Date(now); startOfDay.setHours(0, 0, 0, 0)
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1)
  const head = (table: string) => t(db).from(table).select('*', { count: 'exact', head: true }).eq('tenant_id', tenantId)
  const nowIso = now.toISOString()

  if (group === 'ventas') {
    const todayIso = now.toISOString().slice(0, 10)
    const [today, toShip, month, overdue] = await Promise.all([
      count(head('orders').gte('created_at', startOfDay.toISOString())),
      count(head('orders').in('status', ['pending', 'processing'])),
      (async () => {
        try {
          const { data, error } = await t(db).from('orders').select('total, currency').eq('tenant_id', tenantId).eq('payment_status', 'paid').gte('created_at', startOfMonth.toISOString())
          return error ? null : sumByCurrency((data ?? []) as Array<{ total: number; currency: string | null }>, (o) => ({ amount: o.total, currency: o.currency }))
        } catch { return null }
      })(),
      // Cartera vencida: documentos abiertos o con abonos cuya fecha ya pasó (solo con la función Cartera).
      opts.receivables ? count(head('receivable_documents').in('payment_status', ['open', 'partial', 'overdue']).lt('due_date', todayIso)) : Promise.resolve(null),
    ])
    return [
      { key: 'orders_today', label: 'Pedidos de hoy', value: today, href: '/pedidos' },
      { key: 'to_ship', label: 'Por despachar', value: toShip, href: '/pedidos?status=pending', tone: toShip ? 'warn' : undefined },
      { key: 'sales_month', label: 'Ventas pagadas del mes', value: month, href: '/reportes' },
      { key: 'overdue', label: 'Cartera vencida', value: overdue, href: '/cartera', tone: overdue ? 'warn' : undefined },
    ]
  }
  if (group === 'clientes') {
    const [total, newMonth, segments, repeat] = await Promise.all([
      count(head('customers')),
      count(head('customers').gte('created_at', startOfMonth.toISOString())),
      count(head('customer_segments')),
      repeatCustomers(db, tenantId),
    ])
    return [
      { key: 'customers', label: 'Clientes', value: total, href: '/clientes' },
      { key: 'new_month', label: 'Nuevos este mes', value: newMonth, href: '/clientes' },
      { key: 'repeat', label: 'Clientes recurrentes', value: repeat, href: '/clientes' },
      { key: 'segments', label: 'Segmentos', value: segments, href: '/segmentos' },
    ]
  }
  if (group === 'marketing') {
    const [subs, coupons, promos, vip] = await Promise.all([
      count(head('newsletter_subscribers').eq('active', true)),
      count(head('coupons').eq('active', true).or(`expires_at.is.null,expires_at.gt.${nowIso}`)),
      count(head('promotions').eq('active', true)),
      count(head('vip_campaigns').lte('starts_at', nowIso).gte('ends_at', nowIso)),
    ])
    return [
      { key: 'subscribers', label: 'Suscriptores del boletín', value: subs, href: '/newsletter' },
      { key: 'coupons', label: 'Cupones vigentes', value: coupons, href: '/cupones' },
      { key: 'promotions', label: 'Promociones activas', value: promos, href: '/promociones' },
      { key: 'vip', label: 'Campañas VIP en curso', value: vip, href: '/ventas-vip' },
    ]
  }
  const threshold = Math.max(0, opts.lowStockThreshold ?? 5)
  const [low, out, purchases] = await Promise.all([
    count(head('product_variants').lte('stock', threshold).gt('stock', 0)),
    count(head('product_variants').lte('stock', 0)),
    count(head('purchases').neq('status', 'received')),
  ])
  return [
    { key: 'low_stock', label: 'Variantes bajo mínimo', value: low, href: '/productos?stock=bajo', tone: low ? 'warn' : undefined },
    { key: 'out_of_stock', label: 'Agotadas', value: out, href: '/productos?stock=bajo', tone: out ? 'warn' : undefined },
    { key: 'purchases', label: 'Compras abiertas', value: purchases, href: '/compras' },
  ]
}

/** Clientes con 2 o más pedidos pagados (sobre los últimos 5 000 pedidos pagados). PURA sobre las filas. */
export function countRepeat(rows: Array<{ customer_email: string | null }>): number {
  const n = new Map<string, number>()
  for (const r of rows) { const e = (r.customer_email ?? '').trim().toLowerCase(); if (e) n.set(e, (n.get(e) ?? 0) + 1) }
  return [...n.values()].filter((v) => v >= 2).length
}

async function repeatCustomers(db: Db, tenantId: string): Promise<number | null> {
  try {
    const { data, error } = await t(db).from('orders').select('customer_email').eq('tenant_id', tenantId).eq('payment_status', 'paid').order('created_at', { ascending: false }).limit(5000)
    return error ? null : countRepeat((data ?? []) as Array<{ customer_email: string | null }>)
  } catch { return null }
}
