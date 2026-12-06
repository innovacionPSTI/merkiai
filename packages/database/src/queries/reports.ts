import type { Db } from '../client'
import { currencyDecimals } from '@merkiai/i18n'
import { objectsToCsv } from '../lib/product-import'

/**
 * Reportes de ventas (HU-116). Agrega los pedidos de un rango de fechas para el
 * dashboard de reportes y su exportación. Se EXCLUYEN los cancelados del cálculo
 * de ingresos/ticket. `db` se pasa por parámetro (RLS por tenant / admin).
 */

export interface SalesReportDay { date: string; revenue: number; orders: number; tax?: number }
export interface SalesReportProduct { product_id: number; name: string; qty: number; revenue: number }

export interface SalesReport {
  from: string
  to: string
  /** HU-467 AC-5 · moneda del reporte: los montos son solo de pedidos en esa moneda. */
  currency: string
  /** Monedas con pedidos en el rango (para elegir; nunca se suman entre sí). */
  currencies: string[]
  revenue: number
  orders: number
  avgTicket: number
  byDay: SalesReportDay[]
  topProducts: SalesReportProduct[]
  /** HU-149 AC-3 · impuestos recaudados en el rango (y su desglose por impuesto y tarifa). */
  tax?: number
  taxBreakdown?: Array<{ name: string; rate: number; base: number; tax: number }>
}

interface OrderRow {
  created_at: string
  currency?: string | null
  total: number | null
  status: string | null
  items: unknown
  tax_amount?: number | null
  tax_breakdown?: Array<{ name: string; rate: number; base: number; tax: number }> | null
}

interface ItemRow { product_id?: number; variant_id?: number; product_name?: string; qty?: number; price?: number }

/** YYYY-MM-DD de una fecha ISO (parte local no importa: se usa el prefijo UTC). */
function dayKey(iso: string): string {
  return iso.slice(0, 10)
}

/**
 * Reporte de ventas del rango [from, to] inclusivo (fechas YYYY-MM-DD).
 * `topLimit` controla cuántos productos top devuelve (default 10).
 */
export async function getSalesReport(
  db: Db,
  opts: { from: string; to: string; topLimit?: number; currency?: string | null; baseCurrency?: string; channel?: 'web' | 'pos' | null },
): Promise<SalesReport> {
  const from = opts.from
  const to = opts.to
  const topLimit = opts.topLimit ?? 10

  // `to` inclusivo → límite superior exclusivo = to + 1 día.
  const toExclusive = new Date(`${to}T00:00:00.000Z`)
  toExclusive.setUTCDate(toExclusive.getUTCDate() + 1)

  let query = db
    .from('orders')
    .select('created_at, total, status, items, currency, tax_amount, tax_breakdown')
    .gte('created_at', `${from}T00:00:00.000Z`)
    .lt('created_at', toExclusive.toISOString())
    .order('created_at', { ascending: true })
  // E25 · HU-487 · reporte por canal (tienda en línea / punto de venta).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (opts.channel) query = (query as any).eq('channel', opts.channel)
  const { data } = await query

  const rows = (data ?? []) as OrderRow[]
  // HU-467 AC-5 · un reporte por moneda: los totales nunca mezclan COP con USD.
  const base = (opts.baseCurrency || 'COP').toUpperCase()
  const curOf = (o: OrderRow) => String(o.currency || base).toUpperCase()
  const notCancelled = rows.filter((o) => o.status !== 'cancelled')
  const currencies = [...new Set(notCancelled.map(curOf))].sort((a, b) => (a === base ? -1 : b === base ? 1 : a.localeCompare(b)))
  const currency = (opts.currency || (currencies.includes(base) ? base : currencies[0]) || base).toUpperCase()
  const paid = notCancelled.filter((o) => curOf(o) === currency)

  let revenue = 0
  let taxTotal = 0
  const taxMap = new Map<string, { name: string; rate: number; base: number; tax: number }>()
  const byDayMap = new Map<string, { revenue: number; orders: number; tax: number }>()
  const prodMap = new Map<number, { name: string; qty: number; revenue: number }>()

  for (const o of paid) {
    const total = Number(o.total) || 0
    revenue += total
    const k = dayKey(o.created_at)
    const d = byDayMap.get(k) ?? { revenue: 0, orders: 0, tax: 0 }
    const orderTax = Number(o.tax_amount) || 0
    d.revenue += total; d.orders += 1; d.tax += orderTax
    taxTotal += orderTax
    for (const b of Array.isArray(o.tax_breakdown) ? o.tax_breakdown : []) {
      const key = `${b.name}|${b.rate}`
      const e = taxMap.get(key) ?? { name: b.name, rate: Number(b.rate), base: 0, tax: 0 }
      e.base += Number(b.base) || 0; e.tax += Number(b.tax) || 0
      taxMap.set(key, e)
    }
    byDayMap.set(k, d)

    const items = Array.isArray(o.items) ? (o.items as ItemRow[]) : []
    for (const it of items) {
      const pid = Number(it.product_id ?? it.variant_id ?? 0)
      if (!pid) continue
      const qty = Number(it.qty) || 0
      const line = (Number(it.price) || 0) * qty
      const e = prodMap.get(pid) ?? { name: it.product_name ?? `#${pid}`, qty: 0, revenue: 0 }
      e.qty += qty; e.revenue += line
      prodMap.set(pid, e)
    }
  }

  const orders = paid.length
  const byDay: SalesReportDay[] = [...byDayMap.entries()]
    .map(([date, v]) => ({ date, revenue: v.revenue, orders: v.orders, tax: v.tax }))
    .sort((a, b) => a.date.localeCompare(b.date))
  const topProducts: SalesReportProduct[] = [...prodMap.entries()]
    .map(([product_id, v]) => ({ product_id, name: v.name, qty: v.qty, revenue: v.revenue }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, topLimit)

  return {
    from, to, currency, currencies: currencies.length ? currencies : [currency], revenue, orders,
    avgTicket: orders > 0 ? Math.round((revenue / orders) * 10 ** currencyDecimals(currency)) / 10 ** currencyDecimals(currency) : 0,
    byDay, topProducts,
    tax: taxTotal,
    taxBreakdown: [...taxMap.values()].sort((a, b) => b.tax - a.tax),
  }
}

/** Serializa el detalle diario del reporte a CSV (reusa el serializador común). */
export function salesReportToCsv(report: SalesReport): string {
  const rows = report.byDay.map((d) => ({
    fecha: d.date,
    moneda: report.currency,
    pedidos: d.orders,
    ingresos: d.revenue,
    impuestos: d.tax ?? 0,
  }))
  return objectsToCsv(['fecha', 'moneda', 'pedidos', 'ingresos', 'impuestos'], rows)
}
