import type { Db } from '../client'

/** Un badge de confianza que aparece en la página de producto. */
export interface TrustBadge {
  /** Texto completo del badge, incluyendo emoji si se desea. */
  text: string
  /** Si está activo, se muestra en la tienda. */
  enabled: boolean
}

export type StoreConfig = {
  id: number
  /** Template de presentación del storefront (HU-217). Default 'default'. */
  template: string
  /** Modelo de inventario (HU-237). 'single' | 'multi_location' (gated por plan). */
  inventory_model: 'single' | 'multi_location'
  whatsapp_number: string | null
  store_name: string
  /** Prefijo configurable del número de orden (ej. 'ORD' → ORD-0001). */
  order_prefix: string
  store_description: string | null
  seo_keywords: string | null
  store_email: string | null
  logo_url: string | null
  favicon_url: string | null
  resend_api_key: string | null
  resend_from_email: string | null
  terms_content: string | null
  privacy_content: string | null
  instagram_url: string | null
  instagram_enabled: boolean
  facebook_url: string | null
  facebook_enabled: boolean
  tiktok_url: string | null
  tiktok_enabled: boolean
  maintenance_mode: boolean
  analytics_enabled: boolean
  /** Badges de confianza mostrados en la página de producto. */
  trust_badges: TrustBadge[]
  /** Visibilidad de columnas del footer. */
  footer_show_store: boolean
  footer_show_blog: boolean
  footer_show_legal: boolean
  /** Toggles del navbar. */
  nav_show_cart: boolean
  nav_show_auth: boolean
  nav_show_wishlist: boolean
  /** HU-122a · variantes de disposición elegidas por la tienda (migración 135). */
  layout_variants?: Record<string, string> | null
  /** Proveedor de email activo ('resend' por defecto). */
  email_provider: string
  /** Ola PDP (HU-285/286/287): flags por tienda de la página de producto. */
  pdp_shipping_estimator: boolean
  pdp_recommendations: boolean
  pdp_share_enabled: boolean
  /** HU-106: umbral de stock bajo (alertas de inventario). */
  low_stock_threshold: number
  /** HU-109 · recordatorio de carrito abandonado. */
  abandoned_cart_enabled: boolean
  abandoned_cart_delay_hours: number
  /** HU-110 · retiro en tienda habilitado. */
  pickup_enabled: boolean
  /** HU-477 · IA activada en la tienda (ausente si la migración e17/100 no corrió → activa). */
  ai_enabled?: boolean
  /** HU-138a · asistente de compra en el sitio (ausente si e17/102 no corrió → apagado). */
  assistant_enabled?: boolean
  /** HU-179 · ruteo de despacho (ausente si la migración e17/86 no corrió). */
  fulfillment_routing_mode?: 'default' | 'auto'
  /** Estado del onboarding reanudable (HU-236 v2). null = sin empezar. */
  onboarding_state: OnboardingState | null
  updated_at: string
}

/**
 * Estado persistido del wizard de onboarding (HU-236 v2). Solo guarda lo que no
 * se puede derivar de los datos reales de la tienda: qué preset se aplicó y si
 * el comerciante dio por terminado u omitió el onboarding. El checklist de
 * configuración (productos, tema, dominio, envíos) se calcula en vivo.
 */
export interface OnboardingState {
  /** Key del preset aplicado, o null si aún no se aplicó ninguno. */
  presetApplied: string | null
  /** ISO de cuándo se aplicó el preset. */
  appliedAt: string | null
  /** El comerciante cerró el onboarding sin completarlo. */
  dismissed: boolean
  /** ISO de cuándo se marcó como completado. */
  completedAt: string | null
}

export const EMPTY_ONBOARDING_STATE: OnboardingState = {
  presetApplied: null,
  appliedAt: null,
  dismissed: false,
  completedAt: null,
}

export type UpdateStoreConfigInput = Partial<Omit<StoreConfig, 'id' | 'updated_at'>>

/** Tenant por defecto (coincide con e17/01). Config por-tenant (HU-207). */

const DEFAULT_CONFIG: StoreConfig = {
  id: 1,
  template: 'default',
  inventory_model: 'single',
  whatsapp_number: null,
  store_name: 'Mi Tienda',
  order_prefix: 'ORD',
  store_description: null,
  seo_keywords: null,
  store_email: null,
  logo_url: null,
  favicon_url: null,
  resend_api_key: null,
  resend_from_email: null,
  terms_content: null,
  privacy_content: null,
  instagram_url: null,
  instagram_enabled: true,
  facebook_url: null,
  facebook_enabled: true,
  tiktok_url: null,
  tiktok_enabled: true,
  maintenance_mode: false,
  analytics_enabled: false,
  trust_badges: [],
  footer_show_store: true,
  footer_show_blog: true,
  footer_show_legal: true,
  nav_show_cart: true,
  nav_show_auth: true,
  nav_show_wishlist: true,
  email_provider: 'resend',
  pdp_shipping_estimator: false,
  pdp_recommendations: true,
  pdp_share_enabled: true,
  low_stock_threshold: 5,
  abandoned_cart_enabled: false,
  abandoned_cart_delay_hours: 4,
  pickup_enabled: false,
  onboarding_state: null,
  updated_at: new Date().toISOString(),
}

export async function getStoreConfig(db: Db, tenantId: string): Promise<StoreConfig> {
  const supabase = db
  const { data, error } = await supabase
    .from('store_config')
    .select('*')
    .eq('tenant_id', tenantId)
    .maybeSingle()

  if (error || !data) return DEFAULT_CONFIG
  // Cast through unknown because Supabase types trust_badges as Json (no index sig)
  // but at runtime it is always TrustBadge[] thanks to the migration default.
  return {
    ...(data as unknown as StoreConfig),
    trust_badges: Array.isArray((data as any).trust_badges)
      ? ((data as any).trust_badges as TrustBadge[])
      : [],
  }
}

export async function updateStoreConfig(input: UpdateStoreConfigInput, db: Db, tenantId: string): Promise<StoreConfig> {
  const supabase = db

  // No sobreescribir resend_api_key si viene vacío
  const sanitized: Record<string, unknown> = { ...input }
  if (sanitized['resend_api_key'] === '') delete sanitized['resend_api_key']

  const { data, error } = await supabase
    .from('store_config')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .upsert({ tenant_id: tenantId, ...sanitized, updated_at: new Date().toISOString() } as any, { onConflict: 'tenant_id' })
    .select()
    .single()

  if (error) throw error
  return {
    ...(data as unknown as StoreConfig),
    trust_badges: Array.isArray((data as any).trust_badges)
      ? ((data as any).trust_badges as TrustBadge[])
      : [],
  }
}

/** Lee el estado de onboarding del tenant (HU-236 v2). null = sin empezar. */
export async function getOnboardingState(db: Db, tenantId: string): Promise<OnboardingState | null> {
  const { data, error } = await db
    .from('store_config')
    .select('onboarding_state')
    .eq('tenant_id', tenantId)
    .maybeSingle()
  if (error || !data) return null
  const raw = (data as any).onboarding_state
  return raw ? { ...EMPTY_ONBOARDING_STATE, ...(raw as Partial<OnboardingState>) } : null
}

/**
 * Hace merge del estado de onboarding (HU-236 v2). Solo toca la columna
 * `onboarding_state`; preserva lo demás. Usa upsert por tenant igual que
 * updateStoreConfig.
 */
export async function setOnboardingState(
  patch: Partial<OnboardingState>,
  db: Db,
  tenantId: string,
): Promise<OnboardingState> {
  const current = (await getOnboardingState(db, tenantId)) ?? EMPTY_ONBOARDING_STATE
  const next: OnboardingState = { ...current, ...patch }
  const { error } = await db
    .from('store_config')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .upsert({ tenant_id: tenantId, onboarding_state: next as any, updated_at: new Date().toISOString() } as any, { onConflict: 'tenant_id' })
  if (error) throw error
  return next
}

/** HU-439 · Credenciales de correo legado de `store_config` (o `null`). */
export async function getStoreEmailSettings(db: Db): Promise<{ resend_api_key: string | null; resend_from_email: string | null; store_name: string | null } | null> {
  const { data } = await db.from('store_config').select('resend_api_key, resend_from_email, store_name').single()
  return (data as { resend_api_key: string | null; resend_from_email: string | null; store_name: string | null } | null) ?? null
}
