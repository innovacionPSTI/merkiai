/**
 * Entitlements por plan (E17 · HU-173). Funciones puras que derivan permisos de
 * funcionalidad y límites a partir del plan del tenant. Se aplican en 3 capas:
 * UI (ocultar), API (`requireEntitlement`, autoritativo) y datos (RLS, aislamiento).
 */

export interface PlanEntitlements {
  /** Funcionalidades habilitadas por el plan. */
  features: Record<string, boolean | string | number | null>
  /** Límites cuantitativos (null/undefined = ilimitado). */
  limits: Record<string, number | null>
  /** HU-281 · Matriz rol→secciones del admin por plan (solo roles de staff).
   *  Rol ausente/vacío → acceso por defecto del código. */
  roleAccess?: Record<string, string[]>
}

// ─── Catálogo de secciones del admin (HU-281) ────────────────────────────────
// Fuente compartida para el editor de planes (consola) y la validación. El tipo
// `AdminSection` del admin (apps/admin/src/lib/roles.ts) debe mantenerse en sync
// con estas claves.

export interface AdminSectionDef { key: string; label: string }

export const ADMIN_SECTIONS: AdminSectionDef[] = [
  { key: 'dashboard',     label: 'Panel' },
  { key: 'productos',     label: 'Productos' },
  { key: 'categorias',    label: 'Categorías' },
  { key: 'variantes',     label: 'Variantes' },
  { key: 'pedidos',       label: 'Pedidos' },
  { key: 'clientes',      label: 'Clientes' },
  { key: 'contenido',     label: 'Contenido' },
  { key: 'blog',          label: 'Blog' },
  { key: 'newsletter',    label: 'Newsletter' },
  { key: 'cupones',       label: 'Cupones' },
  { key: 'apariencia',    label: 'Apariencia' },
  { key: 'media',         label: 'Medios' },
  { key: 'configuracion', label: 'Configuración' },
  { key: 'usuarios',      label: 'Usuarios' },
  { key: 'sistema',       label: 'Sistema' },
  { key: 'ventas_vip',    label: 'Ventas VIP' },
]

/** Roles de STAFF cuyo acceso por secciones es configurable por plan. */
export const STAFF_ROLES = ['vendedor', 'gestor_tienda'] as const

/**
 * Secciones efectivas de un rol según el plan (HU-281). Pura.
 *  - Roles NO-staff (admin/super_admin): se devuelve `defaults` (acceso completo).
 *  - Roles staff: override del plan si trae lista no vacía (validada contra las
 *    secciones conocidas, 'dashboard' garantizado); si no, `defaults`.
 */
export function effectiveSectionsForRole(
  role: string,
  defaults: string[],
  roleAccess: Record<string, string[]> | undefined | null,
): string[] {
  if (!(STAFF_ROLES as readonly string[]).includes(role)) return defaults
  const override = roleAccess?.[role]
  if (!Array.isArray(override) || override.length === 0) return defaults
  const valid = new Set(ADMIN_SECTIONS.map((s) => s.key))
  const filtered = override.filter((s) => valid.has(s))
  if (!filtered.includes('dashboard')) filtered.unshift('dashboard')
  return filtered.length ? filtered : defaults
}

/** ¿El plan habilita la funcionalidad `feature`? */
export function hasFeature(ent: PlanEntitlements | null | undefined, feature: string): boolean {
  return Boolean(ent?.features?.[feature])
}

/** ¿`current` está dentro del límite `key`? (sin límite definido = permitido). */
export function withinLimit(
  ent: PlanEntitlements | null | undefined,
  key: string,
  current: number,
): boolean {
  const max = ent?.limits?.[key]
  if (max === null || max === undefined) return true
  return current < max
}

/** Límite declarado para `key`, o null si es ilimitado. */
export function limitOf(ent: PlanEntitlements | null | undefined, key: string): number | null {
  const max = ent?.limits?.[key]
  return typeof max === 'number' ? max : null
}

// ─── Catálogo canónico de entitlements (HU-239) ──────────────────────────────
// Fuente ÚNICA de verdad de todas las claves de features/limits. La usan el
// editor de Planes de la consola (para pintar toggles/inputs), el gating del
// admin/wizard/Constructor y el enforcement server-side. Prohibido usar strings
// sueltos: referenciar siempre `FEATURES`/`LIMITS`.

export type EntitlementKind = 'feature' | 'limit'

export interface EntitlementDef {
  key: string
  kind: EntitlementKind
  /** Etiqueta corta para UI (editor de planes, upsell). */
  label: string
  description: string
  /** Valor por defecto si el plan no lo declara. feature→boolean; limit→number|null (null=ilimitado). */
  default: boolean | number | null
}

/** Claves de funcionalidad (booleanas). */
export const FEATURES = {
  CUSTOM_DOMAIN: 'custom_domain',
  MULTI_LOCATION: 'multi_location',
  AI_DESIGN: 'ai_design',
  PAGE_BUILDER: 'page_builder',
  /** HU-173 · peldaño e-commerce: carrito + checkout habilitados. Sin esta
   *  feature la tienda opera en modo "vitrina/catálogo" (sin venta en línea).
   *  Default true → cero regresión; un plan básico puede ponerla en false. */
  ECOMMERCE: 'ecommerce',
  /** E24 · módulo de Operaciones e inventario (ítems/kardex/compras/producción). */
  INVENTORY: 'inventory',
  /** E24 · HU-407 · listas de precio por canal/ubicación/segmento. */
  PRICE_LISTS: 'price_lists',
  /** E24 · HU-408 · cotizaciones y apartado/reserva. */
  QUOTES: 'quotes',
  /** E27 · ADR-010 · cartera operativa (crédito, encargos con anticipo, apartados). */
  RECEIVABLES: 'receivables',
  /** E27 · consignación a aliados (requiere `multi_location`). */
  CONSIGNMENT: 'consignment',
  /** E19 · Club VIP / acceso anticipado (segmentos + campañas VIP). */
  VIP_EARLY_ACCESS: 'vip_early_access',
  // ── Constructor v2 (HU-359) · cada capacidad se habilita por plan ──────────
  /** HU-351 · layout Filas/Columnas por presets. */
  LAYOUT_ADVANCED: 'layout_avanzado',
  /** HU-352 · overrides de estilo por página (acento/ancho/espaciado). */
  PAGE_STYLE: 'estilo_por_pagina',
  /** HU-353 · tipos de contenido dinámicos (colecciones). */
  COLLECTIONS: 'colecciones',
  /** HU-354 · plantillas por tipo (`/[colección]/[slug]`). */
  TEMPLATES_BY_TYPE: 'plantillas_por_tipo',
  /** HU-355 · bloque de listado/agregador dinámico. */
  DYNAMIC_LIST: 'listado_dinamico',
  /** HU-356 · partials globales reutilizables. */
  GLOBAL_PARTIALS: 'partials_globales',
  /** HU-357 · biblioteca de medios. */
  MEDIA_LIBRARY: 'biblioteca_medios',
  /** HU-358 · biblioteca de bloques guardados. */
  SAVED_BLOCKS: 'bloques_guardados',
  // ── Ola 4 (HU-369) ──────────────────────────────────────────────────────────
  /** Modo "solo contenido": edita textos/imágenes pero NO la estructura. */
  CONTENT_MODE: 'content_mode',
  /** Header/Footer editables como regiones (HU-372). */
  EDITABLE_CHROME: 'editable_chrome',
  /** Elegir entre estructuras de sitio / blueprints (HU-373). */
  SITE_BLUEPRINTS: 'site_blueprints',
  // ── E28 · Internacionalización (ADR-011) ───────────────────────────────────
  /** HU-461 · más de un mercado (países/moneda/precios propios). */
  MARKETS: 'markets',
  /** HU-467 · vender cada mercado en su moneda (precios locales, IVA por país). */
  MULTI_CURRENCY: 'multi_currency',
  // ── E20–E22 · Vertical servicios/educación ─────────────────────────────────
  /** HU-322 · trámites/solicitudes con estados, adjuntos y seguimiento. */
  REQUESTS: 'tramites',
  /** HU-323 · certificados PDF con verificación pública. */
  CERTIFICATES: 'certificados',
  /** HU-311…314 · membresías/matrículas con cobro recurrente. */
  MEMBERSHIPS: 'membresias',
  /** HU-330…332 · píxeles, atribución y email-marketing. */
  MARKETING: 'marketing',
  /** HU-167 · programa de puntos (acumulación por compra y canje a saldo a favor). */
  LOYALTY: 'fidelizacion',
  /** E25 · ADR-015 · punto de venta (venta, caja, devoluciones, periféricos). */
  POS: 'pos',
  /** E25 · HU-424 · servicio en sala (mesas, comandas, propinas, división). */
  POS_DINEIN: 'pos_sala',
  /** E23 · HU-341 · sub-portales con ruta, menú, encabezado/pie, tema y editores propios. */
  SUBPORTALS: 'subportales',
  /** E8 · HU-153 · avisos del pedido por WhatsApp/SMS (requiere un proveedor conectado). */
  MESSAGING: 'mensajeria',
  /** HU-122 · elegir la disposición de cada parte del sitio (navbar, tienda, ficha, carrito). */
  LAYOUT_VARIANTS: 'disposicion',
} as const

/** Claves de límite (cuantitativas; null = ilimitado). */
export const LIMITS = {
  PRODUCTS: 'products',
  USERS: 'users',
  CATEGORIES: 'categories',
  LOCATIONS: 'locations',
  ORDERS_MONTH: 'orders_month',
  AI_GENERATIONS_MONTH: 'ai_generations_month',
  /** E25 · HU-427 · sedes con POS activo (cobro por sede). */
  POS_LOCATIONS: 'pos_sedes',
  /** E25 · HU-427 · cajas emparejadas (cobro por caja). */
  POS_DEVICES: 'pos_cajas',
  // ── Constructor v2 (HU-359) ────────────────────────────────────────────────
  MAX_PAGES: 'max_paginas',
  MAX_COLLECTIONS: 'max_colecciones',
  MAX_COLLECTION_RECORDS: 'max_registros_coleccion',
  MAX_MEDIA_MB: 'max_medios_mb',
  /** HU-369 · niveles permitidos en la navegación. */
  MAX_NAV_DEPTH: 'max_niveles_nav',
  /** E28 · HU-461 · versiones de idioma (locales) publicables en la tienda. */
  MAX_LANGUAGES: 'max_idiomas',
  /** E23 · HU-341 · sub-portales del sitio. */
  MAX_SUBPORTALS: 'max_subportales',
} as const

export const ENTITLEMENTS_CATALOG: EntitlementDef[] = [
  { key: FEATURES.CUSTOM_DOMAIN,  kind: 'feature', label: 'Dominio propio',            description: 'Conectar un dominio propio además del subdominio *.merkiai.com.', default: false },
  { key: FEATURES.MULTI_LOCATION, kind: 'feature', label: 'Sucursales (multi-ubicación)', description: 'Inventario por ubicación, fulfillment por sucursal, click & collect.', default: false },
  { key: FEATURES.AI_DESIGN,      kind: 'feature', label: 'Diseño por IA',             description: 'Generar el diseño/contenido de la tienda con IA.',              default: false },
  { key: FEATURES.PAGE_BUILDER,   kind: 'feature', label: 'Constructor de páginas',    description: 'Editor visual de páginas por bloques.',                        default: false },
  { key: FEATURES.ECOMMERCE,      kind: 'feature', label: 'Comercio electrónico',      description: 'Carrito y checkout (venta en línea). Sin esta feature la tienda opera como vitrina/catálogo.', default: true },
  { key: FEATURES.INVENTORY,      kind: 'feature', label: 'Operaciones e inventario',   description: 'Ítems de inventario, libro de movimientos, compras, recetas y producción.', default: false },
  { key: FEATURES.PRICE_LISTS,    kind: 'feature', label: 'Listas de precio',          description: 'Precios por canal (en línea/mostrador), sede o segmento de cliente, por encima del precio único.', default: false },
  { key: FEATURES.RECEIVABLES,    kind: 'feature', label: 'Cartera',                    description: 'Ventas a crédito, encargos con anticipo y apartados: saldos, abonos, cuotas y estado de cuenta.', default: false },
  { key: FEATURES.REQUESTS,       kind: 'feature', label: 'Trámites',                   description: 'Solicitudes con estados, adjuntos, revisión y seguimiento por el solicitante.', default: false },
  { key: FEATURES.CERTIFICATES,   kind: 'feature', label: 'Certificados',               description: 'Certificados PDF con código de verificación pública.', default: false },
  { key: FEATURES.MEMBERSHIPS,    kind: 'feature', label: 'Membresías y matrículas',    description: 'Planes con cobro recurrente, estado de membresía y portal del cliente.', default: false },
  { key: FEATURES.MARKETING,      kind: 'feature', label: 'Marketing',                  description: 'Píxeles de medición, atribución de campañas y email-marketing.', default: false },
  { key: FEATURES.LOYALTY,        kind: 'feature', label: 'Fidelización (puntos)',      description: 'Puntos por compra, canjeables como saldo a favor en el checkout.', default: false },
  { key: FEATURES.POS,            kind: 'feature', label: 'Punto de venta (POS)',       description: 'Cajas en pos.merkiai.com: venta sin conexión, caja y arqueo, devoluciones, clientes y periféricos.', default: false },
  { key: FEATURES.POS_DINEIN,     kind: 'feature', label: 'Servicio en sala',           description: 'Mesas, comandas a cocina (pantalla o impresa), propinas y división de cuentas (requiere POS).', default: false },
  { key: FEATURES.CONSIGNMENT,    kind: 'feature', label: 'Consignación',               description: 'Dejar mercancía a aliados que la venden y pagan de a poco, con devolución de lo no vendido (requiere multiubicación).', default: false },
  { key: FEATURES.QUOTES,         kind: 'feature', label: 'Cotizaciones y apartado',    description: 'Pedidos en borrador (cotización) convertibles a orden y apartado con abonos parciales.', default: false },
  { key: FEATURES.VIP_EARLY_ACCESS, kind: 'feature', label: 'Club VIP / acceso anticipado', description: 'Segmentos de clientes y campañas de venta exclusiva por tiempo limitado.', default: false },
  // Constructor v2 (HU-359) · features por plan. Default false salvo las dos
  // capacidades base (layout y estilo por página) para no degradar a quien ya
  // construye páginas; el render del contenido ya creado nunca se bloquea (AC-4).
  { key: FEATURES.LAYOUT_ADVANCED,   kind: 'feature', label: 'Layout avanzado (Filas/Columnas)', description: 'Organizar bloques en columnas por presets de proporción.', default: true },
  { key: FEATURES.PAGE_STYLE,        kind: 'feature', label: 'Estilo por página',     description: 'Overrides de acento, ancho de contenedor y espaciado por página.', default: true },
  { key: FEATURES.COLLECTIONS,       kind: 'feature', label: 'Colecciones',           description: 'Tipos de contenido dinámicos (noticias, eventos, cursos, personas).', default: false },
  { key: FEATURES.TEMPLATES_BY_TYPE, kind: 'feature', label: 'Plantillas por tipo',   description: 'Render dinámico de registros de una colección en /[colección]/[slug].', default: false },
  { key: FEATURES.DYNAMIC_LIST,      kind: 'feature', label: 'Listado dinámico',      description: 'Bloque de listado/agregador sobre colecciones.', default: false },
  { key: FEATURES.GLOBAL_PARTIALS,   kind: 'feature', label: 'Partials globales',     description: 'Bloques globales reutilizables (encabezados, pies, avisos).', default: false },
  { key: FEATURES.MEDIA_LIBRARY,     kind: 'feature', label: 'Biblioteca de medios',  description: 'Gestor central de imágenes y archivos.', default: false },
  { key: FEATURES.SAVED_BLOCKS,      kind: 'feature', label: 'Bloques guardados',     description: 'Guardar y reutilizar bloques entre páginas.', default: false },
  { key: FEATURES.CONTENT_MODE,      kind: 'feature', label: 'Modo solo contenido',   description: 'Edita textos/imágenes pero no la estructura (plan básico).', default: false },
  { key: FEATURES.EDITABLE_CHROME,   kind: 'feature', label: 'Header/Footer editables', description: 'Construir el encabezado y el pie con bloques (regiones).', default: false },
  { key: FEATURES.SITE_BLUEPRINTS,   kind: 'feature', label: 'Estructuras de sitio',   description: 'Elegir entre estructuras de sitio (blueprints) por plan.', default: false },
  { key: FEATURES.MARKETS,           kind: 'feature', label: 'Mercados',              description: 'Vender en varios mercados (países) con su propia configuración de idiomas, precios y dominio.', default: false },
  { key: FEATURES.MULTI_CURRENCY,    kind: 'feature', label: 'Multimoneda',           description: 'Vender cada mercado en su moneda: precios locales (lista o tasa fija), IVA por país y reportes por moneda. Requiere mercados.', default: false },
  { key: FEATURES.SUBPORTALS,        kind: 'feature', label: 'Sub-portales',          description: 'Portales dentro del sitio (p. ej. facultades) con su ruta, menú, encabezado/pie, tema, editores y analítica propios.', default: false },
  // Default true + gating con `featureAllowed`: solo se apagan si el plan lo dice explícitamente.
  { key: FEATURES.MESSAGING,         kind: 'feature', label: 'WhatsApp y SMS',        description: 'Avisos del pedido (pago, envío y entrega) por WhatsApp o SMS a quien los autoriza en el checkout.', default: true },
  { key: FEATURES.LAYOUT_VARIANTS,   kind: 'feature', label: 'Disposición del sitio', description: 'Elegir cómo se organiza cada parte del sitio (barra de navegación, tienda, ficha y carrito) por encima de la plantilla.', default: true },
  { key: LIMITS.PRODUCTS,             kind: 'limit', label: 'Productos',            description: 'Máximo de productos publicables.',        default: null },
  { key: LIMITS.USERS,                kind: 'limit', label: 'Usuarios del panel',   description: 'Máximo de usuarios del admin.',           default: null },
  { key: LIMITS.CATEGORIES,           kind: 'limit', label: 'Categorías',           description: 'Máximo de categorías.',                   default: null },
  { key: LIMITS.LOCATIONS,            kind: 'limit', label: 'Sucursales',           description: 'Máximo de ubicaciones (requiere multi_location).', default: null },
  { key: LIMITS.ORDERS_MONTH,         kind: 'limit', label: 'Pedidos por mes',      description: 'Máximo de pedidos mensuales.',            default: null },
  { key: LIMITS.AI_GENERATIONS_MONTH, kind: 'limit', label: 'Generaciones IA/mes',  description: 'Máximo de generaciones con IA al mes (textos de producto, diseño…). 0 = el plan no incluye IA.', default: null },
  { key: LIMITS.POS_LOCATIONS,        kind: 'limit', label: 'Sedes con POS',        description: 'Máximo de sedes con cajas activas (cobro por sede).', default: null },
  { key: LIMITS.POS_DEVICES,          kind: 'limit', label: 'Cajas POS',            description: 'Máximo de cajas emparejadas (cobro por caja).', default: null },
  { key: LIMITS.MAX_PAGES,            kind: 'limit', label: 'Páginas',              description: 'Máximo de páginas del sitio (Constructor/Contenido).', default: null },
  { key: LIMITS.MAX_COLLECTIONS,      kind: 'limit', label: 'Colecciones',          description: 'Máximo de colecciones (tipos de contenido).', default: null },
  { key: LIMITS.MAX_COLLECTION_RECORDS, kind: 'limit', label: 'Registros por colección', description: 'Máximo de registros por colección.', default: null },
  { key: LIMITS.MAX_MEDIA_MB,         kind: 'limit', label: 'Almacenamiento de medios (MB)', description: 'Tamaño máximo de la biblioteca de medios.', default: null },
  { key: LIMITS.MAX_NAV_DEPTH,        kind: 'limit', label: 'Niveles de navegación', description: 'Niveles permitidos en el menú (1 = sin subelementos).', default: null },
  // E28 · el plan base incluye 1 idioma (comportamiento histórico). es-CO y en-US cuentan como 2.
  { key: LIMITS.MAX_SUBPORTALS,       kind: 'limit', label: 'Sub-portales',          description: 'Máximo de sub-portales del sitio (requiere la función Sub-portales).', default: null },
  { key: LIMITS.MAX_LANGUAGES,        kind: 'limit', label: 'Idiomas',               description: 'Versiones de idioma publicables (cada variante regional cuenta: es-CO y es-MX son 2).', default: 1 },
]

export function entitlementDef(key: string): EntitlementDef | undefined {
  return ENTITLEMENTS_CATALOG.find((e) => e.key === key)
}

/** Feature resuelta: valor del plan, o el default del catálogo si no lo declara. */
export function resolveFeature(ent: PlanEntitlements | null | undefined, key: string): boolean {
  const v = ent?.features?.[key]
  if (v === undefined || v === null) return Boolean(entitlementDef(key)?.default)
  return Boolean(v)
}

/**
 * HU-359 · capacidades que existían antes de su entitlement (medios, bloques
 * guardados, partials, listado dinámico, plantillas por tipo): se bloquean solo si
 * el plan las **apaga explícitamente** (`false`). Sin dato → permitidas, así
 * ningún comercio pierde lo que ya usaba (degradación segura, AC-4).
 */
export function featureAllowed(ent: PlanEntitlements | null | undefined, key: string): boolean {
  return ent?.features?.[key] !== false
}

/** Límite resuelto: valor del plan, o el default del catálogo. null = ilimitado. */
export function resolveLimit(ent: PlanEntitlements | null | undefined, key: string): number | null {
  const v = ent?.limits?.[key]
  if (v === undefined) {
    const d = entitlementDef(key)?.default
    return typeof d === 'number' ? d : null
  }
  return typeof v === 'number' ? v : null
}

/** Error de entitlement — los bordes API lo mapean a 402/403 con `key`/`kind`. */
export class EntitlementError extends Error {
  readonly code = 'ENTITLEMENT'
  constructor(
    readonly kind: EntitlementKind,
    readonly key: string,
    message: string,
    readonly meta?: { limit?: number; current?: number },
  ) {
    super(message)
    this.name = 'EntitlementError'
  }
}

/** Enforcement server-side: lanza `EntitlementError` si el plan no habilita la feature. */
export function requireFeature(ent: PlanEntitlements | null | undefined, key: string): void {
  if (!resolveFeature(ent, key)) {
    throw new EntitlementError('feature', key, `Tu plan no incluye: ${entitlementDef(key)?.label ?? key}.`)
  }
}

/** Enforcement server-side: lanza si `current` alcanza/supera el límite del plan. */
export function enforceLimit(ent: PlanEntitlements | null | undefined, key: string, current: number): void {
  const max = resolveLimit(ent, key)
  if (max !== null && current >= max) {
    throw new EntitlementError('limit', key, `Alcanzaste el límite de ${entitlementDef(key)?.label ?? key} de tu plan (${max}).`, { limit: max, current })
  }
}

// ─── HU-529 · funciones del plan visibles («Disponible en el plan X») ────────

export interface PublicPlan { key: string; name: string; price_cents: number; currency: string; features: Record<string, unknown> | null }

/** El plan activo más barato que incluye la función (null si ninguno). PURA. */
export function cheapestPlanWith(plans: PublicPlan[], feature: string): PublicPlan | null {
  const ok = plans.filter((p) => resolveFeature({ features: (p.features ?? {}) as PlanEntitlements['features'], limits: {} }, feature))
  return ok.sort((a, b) => a.price_cents - b.price_cents)[0] ?? null
}

/** Funciones del catálogo que el plan actual NO incluye (sin control plane → ninguna). PURA. */
export function featuresNotIncluded(ent: PlanEntitlements | null | undefined): EntitlementDef[] {
  if (!ent) return []
  return ENTITLEMENTS_CATALOG.filter((d) => d.kind === 'feature' && !resolveFeature(ent, d.key))
}
