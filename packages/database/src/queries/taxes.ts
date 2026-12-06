/**
 * E6 · HU-149 · Motor de impuestos por clase de producto y destino.
 *
 * Una tienda define clases (General, Reducido, Excluido…) y, por clase, tarifas
 * por país y región. El checkout resuelve la tarifa de cada línea según la clase
 * del producto y la dirección de entrega (gana la regla más específica:
 * país+región > país > cualquier destino), reparte los descuentos en proporción
 * y devuelve el impuesto total con su desglose. Sin reglas, se mantiene la tarifa
 * única del mercado (HU-467).
 */
import type { Db } from '../client'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export interface TaxClass { id: number; name: string; is_default: boolean }
export interface TaxRule { id: number; tax_class_id: number; country: string | null; region: string | null; rate: number; tax_name: string }
export interface TaxDestination { country?: string | null; region?: string | null }
export interface TaxLineInput { amount: number; taxClassId: number | null }
export interface TaxBreakdownEntry { name: string; rate: number; base: number; tax: number }
export interface OrderTaxResult {
  tax: number
  /** Total final: igual al gravable si los precios incluyen impuesto; gravable + impuesto si no. */
  total: number
  breakdown: TaxBreakdownEntry[]
  /** Tarifa aplicada a cada línea (mismo orden que la entrada), para guardar en el pedido. */
  lineRates: number[]
  shippingRate: number
}

const norm = (v?: string | null) => (v ?? '').trim().toUpperCase()
const dec = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d

/** Regla aplicable a una clase y destino (la más específica). PURA. */
export function resolveTaxRule(classId: number | null, dest: TaxDestination, rules: TaxRule[], defaultClassId: number | null): TaxRule | null {
  const cls = classId ?? defaultClassId
  if (cls == null) return null
  const country = norm(dest.country), region = norm(dest.region)
  let best: TaxRule | null = null, score = -1
  for (const r of rules) {
    if (r.tax_class_id !== cls) continue
    const rc = norm(r.country), rr = norm(r.region)
    if (rc && rc !== country) continue
    if (rr && rr !== region) continue
    const s = (rc ? 1 : 0) + (rr ? 2 : 0)
    if (s > score) { best = r; score = s }
  }
  return best
}

/**
 * Impuestos de un pedido. `discount` se reparte en proporción entre las líneas
 * (no el envío); el envío usa la clase por defecto. PURA.
 */
export function computeOrderTaxes(input: {
  lines: TaxLineInput[]
  shipping: number
  discount: number
  destination: TaxDestination
  rules: TaxRule[]
  defaultClassId: number | null
  pricesIncludeTax: boolean
  decimals?: number
}): OrderTaxResult {
  const d = input.decimals ?? 2
  const goods = input.lines.reduce((n, l) => n + Math.max(0, l.amount), 0)
  const discount = Math.min(Math.max(0, input.discount), goods)
  const factor = goods > 0 ? (goods - discount) / goods : 0
  const groups = new Map<string, TaxBreakdownEntry>()
  let taxSum = 0, taxable = 0
  const add = (amount: number, rule: TaxRule | null) => {
    const rate = rule?.rate ?? 0
    const base = input.pricesIncludeTax ? amount / (1 + rate / 100) : amount
    const tax = input.pricesIncludeTax ? amount - base : base * (rate / 100)
    taxable += amount
    taxSum += tax
    if (rate > 0) {
      const key = `${rule!.tax_name}|${rate}`
      const g = groups.get(key) ?? { name: rule!.tax_name, rate, base: 0, tax: 0 }
      g.base += base; g.tax += tax
      groups.set(key, g)
    }
    return rate
  }
  const lineRates = input.lines.map((l) => add(Math.max(0, l.amount) * factor, resolveTaxRule(l.taxClassId, input.destination, input.rules, input.defaultClassId)))
  const shippingRate = input.shipping > 0 ? add(input.shipping, resolveTaxRule(null, input.destination, input.rules, input.defaultClassId)) : 0
  const tax = dec(taxSum, d)
  return {
    tax,
    total: dec(input.pricesIncludeTax ? taxable : taxable + tax, d),
    breakdown: [...groups.values()].map((g) => ({ ...g, base: dec(g.base, d), tax: dec(g.tax, d) })).sort((a, b) => b.tax - a.tax),
    lineRates,
    shippingRate,
  }
}

/** Valida una regla del panel. PURA. */
export function normalizeTaxRule(input: Record<string, unknown>): { ok: true; value: Omit<TaxRule, 'id'> } | { ok: false; error: string } {
  const classId = Number(input.tax_class_id)
  if (!Number.isInteger(classId) || classId <= 0) return { ok: false, error: 'Elige la clase de impuesto.' }
  const rate = Number(input.rate)
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) return { ok: false, error: 'La tarifa debe estar entre 0 y 100.' }
  const country = norm(typeof input.country === 'string' ? input.country : '') || null
  if (country && !/^[A-Z]{2}$/.test(country)) return { ok: false, error: 'El país va con su código de dos letras (CO, MX, ES…).' }
  const region = typeof input.region === 'string' && input.region.trim() ? input.region.trim().slice(0, 60) : null
  if (region && !country) return { ok: false, error: 'Para una región indica también el país.' }
  const taxName = typeof input.tax_name === 'string' && input.tax_name.trim() ? input.tax_name.trim().slice(0, 20) : 'IVA'
  return { ok: true, value: { tax_class_id: classId, country, region, rate: Math.round(rate * 1000) / 1000, tax_name: taxName } }
}

// ── Persistencia ─────────────────────────────────────────────────────────────

export async function listTaxClasses(db: Db, tenantId: string): Promise<TaxClass[]> {
  const { data } = await t(db).from('tax_classes').select('id, name, is_default').eq('tenant_id', tenantId).order('id')
  return (data ?? []) as TaxClass[]
}

export async function listTaxRules(db: Db, tenantId: string): Promise<TaxRule[]> {
  const { data } = await t(db).from('tax_rules').select('id, tax_class_id, country, region, rate, tax_name').eq('tenant_id', tenantId).order('id')
  return ((data ?? []) as TaxRule[]).map((r) => ({ ...r, rate: Number(r.rate) }))
}

/** Configuración completa para el checkout (vacía = usar la tarifa del mercado). */
export async function getTaxSetup(db: Db, tenantId: string): Promise<{ classes: TaxClass[]; rules: TaxRule[]; defaultClassId: number | null; active: boolean }> {
  const [classes, rules] = await Promise.all([listTaxClasses(db, tenantId).catch(() => []), listTaxRules(db, tenantId).catch(() => [])])
  const defaultClassId = classes.find((c) => c.is_default)?.id ?? null
  return { classes, rules, defaultClassId, active: rules.length > 0 }
}

export async function createTaxClass(db: Db, tenantId: string, name: string, isDefault: boolean): Promise<TaxClass> {
  const n = name.trim().slice(0, 60)
  if (n.length < 2) throw new Error('Escribe el nombre de la clase.')
  if (isDefault) await t(db).from('tax_classes').update({ is_default: false }).eq('tenant_id', tenantId).eq('is_default', true)
  const { data, error } = await t(db).from('tax_classes').insert({ tenant_id: tenantId, name: n, is_default: isDefault }).select('id, name, is_default').single()
  if (error) throw new Error(String(error.message ?? '').includes('duplicate') ? 'Ya existe una clase con ese nombre.' : 'No se pudo crear la clase.')
  return data as TaxClass
}

export async function setDefaultTaxClass(db: Db, tenantId: string, id: number): Promise<void> {
  await t(db).from('tax_classes').update({ is_default: false }).eq('tenant_id', tenantId).eq('is_default', true)
  const { error } = await t(db).from('tax_classes').update({ is_default: true }).eq('tenant_id', tenantId).eq('id', id)
  if (error) throw new Error('No se pudo marcar como clase por defecto.')
}

export async function deleteTaxClass(db: Db, tenantId: string, id: number): Promise<void> {
  const { error } = await t(db).from('tax_classes').delete().eq('tenant_id', tenantId).eq('id', id)
  if (error) throw new Error('No se pudo eliminar la clase.')
}

export async function createTaxRule(db: Db, tenantId: string, v: Omit<TaxRule, 'id'>): Promise<TaxRule> {
  const { data, error } = await t(db).from('tax_rules').insert({ tenant_id: tenantId, ...v }).select('id, tax_class_id, country, region, rate, tax_name').single()
  if (error) throw new Error(String(error.message ?? '').includes('duplicate') ? 'Ya hay una tarifa para esa clase y ese destino.' : 'No se pudo guardar la tarifa.')
  return { ...(data as TaxRule), rate: Number((data as TaxRule).rate) }
}

export async function deleteTaxRule(db: Db, tenantId: string, id: number): Promise<void> {
  const { error } = await t(db).from('tax_rules').delete().eq('tenant_id', tenantId).eq('id', id)
  if (error) throw new Error('No se pudo eliminar la tarifa.')
}

/** Clase de impuesto de cada variante (por su producto). */
export async function getVariantTaxClasses(db: Db, variantIds: number[]): Promise<Map<number, number | null>> {
  const out = new Map<number, number | null>()
  if (!variantIds.length) return out
  const { data } = await t(db).from('product_variants').select('id, products!inner(tax_class_id)').in('id', variantIds)
  for (const v of (data ?? []) as Array<{ id: number; products: { tax_class_id: number | null } | Array<{ tax_class_id: number | null }> }>) {
    const p = Array.isArray(v.products) ? v.products[0] : v.products
    out.set(v.id, p?.tax_class_id ?? null)
  }
  return out
}

export async function setProductTaxClass(db: Db, tenantId: string, productId: number, taxClassId: number | null): Promise<void> {
  const { error } = await t(db).from('products').update({ tax_class_id: taxClassId }).eq('tenant_id', tenantId).eq('id', productId)
  if (error) throw new Error('No se pudo asignar la clase de impuesto.')
}
