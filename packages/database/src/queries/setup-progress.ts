/**
 * E29 · HU-531 · Datos de avance de «Configura tu tienda»: qué está listo en la
 * tienda (solo lectura transversal; cada consulta falla a «no listo»).
 */
import type { Db } from '../client'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

export interface SetupFacts {
  products: number
  payment: boolean
  shipping: boolean
  taxes: boolean
  email: boolean
  messaging: boolean
  marketing: boolean
  logo: boolean
  legal: boolean
}

const LEGAL_SLUGS = ['terms', 'privacy', 'terminos', 'privacidad', 'terminos-y-condiciones', 'politica-de-privacidad']

export async function getSetupFacts(db: Db, tenantId: string): Promise<SetupFacts> {
  const safe = async <R>(p: () => Promise<R>, fallback: R): Promise<R> => { try { return await p() } catch { return fallback } }
  const active = (kind: string) => safe(async () => {
    const { data, error } = await t(db).from('integration_instances').select('id').eq('tenant_id', tenantId).eq('kind', kind).eq('is_active', true).eq('enabled', true).limit(1)
    return !error && (data ?? []).length > 0
  }, false)
  const [products, payment, shippingInst, shippingCfg, taxes, email, messaging, marketing, cfg, legalPages] = await Promise.all([
    safe(async () => { const { count } = await t(db).from('products').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId); return count ?? 0 }, 0),
    active('payment'),
    active('shipping'),
    safe(async () => {
      const { data } = await t(db).from('shipping_config').select('fixed_rate, free_shipping_enabled').eq('tenant_id', tenantId).maybeSingle()
      return !!data && (Number(data.fixed_rate) > 0 || data.free_shipping_enabled === true)
    }, false),
    safe(async () => { const { data, error } = await t(db).from('tax_rules').select('id').eq('tenant_id', tenantId).limit(1); return !error && (data ?? []).length > 0 }, false),
    active('email'),
    active('messaging'),
    active('marketing'),
    safe(async () => { const { data } = await t(db).from('store_config').select('logo_url, terms_content, privacy_content').eq('tenant_id', tenantId).maybeSingle(); return data as { logo_url?: string | null; terms_content?: string | null; privacy_content?: string | null } | null }, null),
    safe(async () => { const { data, error } = await t(db).from('pages').select('key').eq('tenant_id', tenantId).in('slug', LEGAL_SLUGS).limit(1); return !error && (data ?? []).length > 0 }, false),
  ])
  const filled = (v: string | null | undefined) => typeof v === 'string' && v.trim().length > 0
  return {
    products, payment, shipping: shippingInst || shippingCfg, taxes, email, messaging, marketing,
    logo: filled(cfg?.logo_url),
    legal: legalPages || (filled(cfg?.terms_content) && filled(cfg?.privacy_content)),
  }
}
