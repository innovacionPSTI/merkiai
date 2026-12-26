/**
 * HU-195 / HU-197 · Mapa de dominios (bounded contexts) de la base de la tienda.
 *
 * Cada TABLA pertenece a un solo dominio (dueño: el único que la escribe) y cada
 * MÓDULO de `packages/database/src` pertenece a un dominio. `api` son los módulos
 * que otros dominios pueden importar (la API pública del dominio). Lo verifica
 * `scripts/check-domain-boundaries.mjs` y lo documenta `docs/architecture/dominios.md`.
 *
 * Rutas de módulo: relativas a `packages/database/src`, sin extensión. Un patrón
 * que termina en `/*` cubre la carpeta completa.
 *
 * `kernel`: piezas compartidas sin tablas de negocio (cliente, tipos, utilidades
 * puras); cualquiera las puede importar.
 * `orchestrators`: procesos que por naturaleza cruzan dominios (sembrar o borrar
 * una tienda, aplicar un preset, exportar el sitio, exportar/borrar datos de un
 * cliente, retención). Pueden escribir en varios dominios y quedan listados aquí
 * con su motivo; no son dueños de tablas.
 */

export const KERNEL = [
  'client', 'types', 'index', 'testing', 'attribution',
  'lib/redact', 'lib/tracing', 'lib/error-reporter', 'lib/secret-box', 'lib/csv', 'lib/slug', 'lib/contract', 'lib/event-contracts',
  'queries/index', 'providers/registry',
]

export const ORCHESTRATORS = {
  'queries/seed': 'siembra una tienda nueva en todos los dominios',
  'queries/teardown': 'borra una tienda completa (todos los dominios)',
  'queries/apply-preset': 'aplica un preset: catálogo, contenido, tema y configuración',
  'queries/store-to-preset': 'lee la tienda completa para guardarla como preset',
  'queries/site-package': 'exporta/importa el sitio (contenido, catálogo, configuración)',
  'queries/site-backups': 'respaldos programados: lee el sitio y los datos de varios dominios (HU-133)',
  'queries/admin-site-snapshot': 'foto del sitio para el panel (lectura transversal)',
  'queries/customer-privacy': 'exportar/borrar los datos de un cliente en todos los dominios (HU-151)',
  'queries/retention': 'retención de datos operativos en varios dominios (HU-185)',
  'queries/dashboard': 'tablero del panel (lectura transversal)',
  'queries/reports': 'reportes (lectura transversal)',
  'queries/admin-lookups': 'listas de selección del panel (lectura transversal)',
  'queries/setup-progress': 'avance de «Configura tu tienda»: pagos, envíos, impuestos, correo, sitio (lectura transversal, HU-531)',
  'queries/group-kpis': 'indicadores del inicio de cada grupo del menú (lectura transversal, HU-528)',
  'queries/admin-search': 'buscador de comandos del panel: pedidos, clientes y productos (lectura transversal, HU-530)',
}

/** @type {Record<string, { description: string, tables: string[], modules: string[], api: string[] }>} */
export const DOMAINS = {
  catalog: {
    description: 'Productos, variantes, categorías, precios por lista, paquetes y reseñas',
    tables: ['products', 'product_variants', 'variant_types', 'categories', 'product_reviews', 'bundles', 'bundle_components',
      'price_lists', 'price_list_items', 'modifier_groups', 'modifier_options', 'product_translations', 'category_translations'],
    modules: ['queries/products', 'queries/admin-products', 'queries/admin-categories', 'queries/variant-types', 'queries/variant-prices',
      'queries/reviews', 'queries/bundles', 'queries/price-lists', 'queries/modifiers', 'queries/carousel',
      'queries/recommendations', 'queries/market-pricing', 'queries/thumbnails', 'lib/product-import', 'lib/category-import'],
    api: ['queries/products', 'queries/variant-prices', 'queries/bundles', 'queries/price-lists', 'queries/market-pricing', 'queries/recommendations'],
  },
  inventory: {
    description: 'Existencias, sedes, unidades de medida, movimientos (ledger), compras, producción, lotes y seriales',
    tables: ['stock_items', 'stock_movements', 'stock_transfers', 'stock_lots', 'stock_serials', 'locations', 'suppliers',
      'purchases', 'purchase_items', 'uoms', 'boms', 'bom_components', 'production_orders', 'stock_notifications', 'order_item_traces'],
    modules: ['queries/stock-items', 'queries/stock-movements', 'queries/stock-transfer', 'queries/locations', 'queries/procurement',
      'queries/bom', 'queries/production', 'queries/costing', 'queries/opening-stock', 'queries/sale-ledger', 'queries/stock-notifications',
      'queries/operations-alerts', 'queries/operations-report', 'queries/stock-traces', 'queries/uom', 'lib/stock'],
    api: ['lib/stock', 'queries/sale-ledger', 'queries/locations', 'queries/stock-items', 'queries/stock-movements', 'queries/stock-traces', 'queries/uom', 'queries/production', 'queries/stock-transfer'],
  },
  sales: {
    description: 'Carrito, pedidos, cotizaciones, devoluciones, reembolsos, riesgo, ruteo de despacho y retiro en tienda',
    tables: ['orders', 'cart_items', 'abandoned_carts', 'quotes', 'quote_items', 'order_returns', 'order_refunds', 'order_risk', 'wishlist_items'],
    modules: ['queries/orders', 'queries/cart', 'queries/abandoned-carts', 'queries/quotes', 'queries/returns', 'queries/refunds',
      'queries/order-risk', 'queries/pickup', 'queries/wishlist', 'queries/purchase-patterns', 'queries/fulfillment-routing', 'lib/checkout-pricing'],
    api: ['queries/orders', 'lib/checkout-pricing', 'queries/refunds', 'queries/returns', 'queries/fulfillment-routing', 'queries/pickup', 'queries/purchase-patterns'],
  },
  customers: {
    description: 'Clientes, direcciones, segmentos y perfiles',
    tables: ['customers', 'customer_addresses', 'shipping_profiles', 'customer_segments', 'customer_segment_members', 'profiles'],
    modules: ['queries/customers', 'queries/customer-addresses', 'queries/segments', 'queries/affinity-clusters', 'queries/segment-suggest', 'queries/admin-users', 'lib/customer-import'],
    api: ['queries/customers', 'queries/customer-addresses', 'queries/segments', 'queries/segment-suggest'],
  },
  promotions: {
    description: 'Cupones, promociones, campañas VIP, tarjetas de regalo, saldo a favor y fidelización',
    tables: ['coupons', 'promotions', 'gift_cards', 'store_credit_ledger', 'store_value_redemptions', 'loyalty_programs', 'loyalty_ledger',
      'vip_campaigns', 'vip_campaign_scope', 'vip_campaign_templates', 'vip_campaign_notifications'],
    modules: ['queries/coupons', 'queries/promotions', 'queries/gift-cards', 'queries/loyalty', 'queries/vip-campaigns', 'queries/vip-recurrence', 'lib/coupon-import'],
    api: ['queries/coupons', 'queries/promotions', 'queries/gift-cards', 'queries/loyalty', 'queries/vip-campaigns'],
  },
  payments: {
    description: 'Configuración de pasarelas, instancias de integración, conciliación e idempotencia de webhooks',
    tables: ['payment_config', 'integration_instances', 'processed_webhook_events'],
    modules: ['queries/payment-config', 'queries/integration-instances', 'providers/payment/*', 'lib/bold-reconcile', 'lib/wompi-reconcile',
      'lib/tucompra-reconcile', 'lib/webhook-idempotency'],
    api: ['queries/payment-config', 'queries/integration-instances', 'providers/payment/*', 'lib/webhook-idempotency',
      'lib/bold-reconcile', 'lib/wompi-reconcile', 'lib/tucompra-reconcile'],
  },
  shipping: {
    description: 'Configuración de envíos y estados de guía',
    tables: ['shipping_config'],
    modules: ['queries/shipping-config', 'lib/shipping-config', 'providers/shipping/*'],
    api: ['queries/shipping-config', 'lib/shipping-config', 'providers/shipping/*'],
  },
  fiscal: {
    description: 'Impuestos y facturación electrónica',
    tables: ['tax_classes', 'tax_rules', 'fiscal_documents', 'fiscal_numbering_ranges', 'fiscal_settings'],
    modules: ['queries/taxes', 'queries/einvoicing', 'providers/invoicing/*'],
    api: ['queries/taxes', 'queries/einvoicing', 'providers/invoicing/*'],
  },
  receivables: {
    description: 'Cartera: cuentas por cobrar, cuotas, abonos, consignación',
    tables: ['receivable_documents', 'receivable_installments', 'receivable_invoice_events', 'receivable_lines', 'receivable_movements', 'receivables_settings'],
    modules: ['queries/receivables', 'queries/receivables-engine', 'queries/receivables-link'],
    api: ['queries/receivables', 'queries/receivables-engine', 'queries/receivables-link'],
  },
  pos: {
    description: 'Punto de venta: cajas, cajeros, turnos, pagos, metas, mesas y comandas',
    tables: ['pos_devices', 'pos_goals', 'pos_location_goals', 'pos_panel_supervisors', 'pos_kitchen_tickets', 'pos_operators', 'pos_pairing_codes', 'pos_settings', 'pos_sync_events',
      'pos_tables', 'pos_tenders', 'cash_sessions', 'cash_movements'],
    modules: ['queries/pos', 'pos/*'],
    api: ['queries/pos', 'pos/*'],
  },
  content: {
    description: 'Sitio: páginas, secciones, colecciones, blog, menú, temas, traducciones, medios, sub-portales e intranet',
    tables: ['pages', 'page_sections', 'section_items', 'collections', 'collection_items', 'blog_posts', 'nav_items', 'themes', 'saved_blocks',
      'content_revisions', 'redirects', 'page_translations', 'blog_post_translations', 'media_assets', 'subportals', 'subportal_editors',
      'portal_groups', 'portal_group_members', 'private_files', 'page_view_daily', 'storage_objects'],
    modules: ['queries/pages', 'queries/content', 'queries/content-draft', 'queries/content-revisions', 'queries/admin-cms', 'queries/admin-content',
      'queries/collections', 'queries/collection-import', 'queries/collection-package', 'queries/blog', 'queries/nav', 'queries/themes',
      'queries/saved-blocks', 'queries/redirects', 'queries/translations', 'queries/translation-workspace', 'queries/media', 'queries/subportals',
      'queries/portal', 'queries/page-package', 'queries/page-schedule', 'queries/template-package', 'queries/blueprint', 'queries/home',
      'queries/storage-usage', 'blocks/*', 'lib/blog-import', 'lib/preview', 'providers/storage/*', 'providers/cdn/*'],
    api: ['queries/pages', 'queries/content', 'queries/collections', 'queries/blog', 'queries/translations', 'queries/home', 'queries/nav',
      'queries/themes', 'blocks/*', 'providers/storage/*', 'providers/cdn/*', 'queries/media', 'queries/portal', 'queries/page-package'],
  },
  services: {
    description: 'Formularios, trámites, certificados y membresías',
    tables: ['form_submissions', 'requests', 'request_types', 'request_events', 'request_attachments', 'certificates',
      'memberships', 'membership_plans', 'membership_charges', 'membership_events'],
    modules: ['queries/forms', 'queries/requests', 'queries/certificates', 'queries/memberships', 'lib/certificate-pdf'],
    api: ['queries/forms', 'queries/requests', 'queries/certificates', 'queries/memberships'],
  },
  messaging: {
    description: 'Correo transaccional, plantillas, bitácora de envíos y boletín',
    tables: ['email_log', 'email_templates', 'newsletter_subscribers', 'email_suppressions', 'customer_consents'],
    modules: ['queries/email-log', 'queries/email-templates', 'queries/newsletter', 'queries/marketing', 'queries/email-suppressions', 'lib/email', 'lib/email-config', 'lib/email-suppression', 'lib/email-webhook',
      'lib/storefront-email', 'providers/email/*', 'providers/messaging/*', 'queries/messaging', 'queries/customer-consents', 'lib/consents'],
    api: ['queries/email-log', 'queries/email-templates', 'lib/email', 'lib/email-config', 'lib/storefront-email', 'providers/email/*', 'queries/newsletter', 'queries/email-suppressions', 'lib/email-suppression', 'lib/email-webhook', 'providers/messaging/*', 'queries/messaging', 'queries/customer-consents', 'lib/consents'],
  },
  intelligence: {
    description: 'IA, embeddings, eventos de comportamiento y métricas de experiencia',
    tables: ['ai_events', 'ai_usage', 'behavior_events', 'product_embeddings', 'web_vitals'],
    modules: ['queries/ai-events', 'queries/ai-usage', 'queries/behavior', 'queries/product-embeddings', 'queries/web-vitals', 'providers/ai/*'],
    api: ['queries/ai-events', 'queries/ai-usage', 'queries/behavior', 'queries/product-embeddings', 'providers/ai/*', 'queries/web-vitals'],
  },
  platform: {
    description: 'Configuración de la tienda, mercados, auditoría, límites, eventos de dominio e integraciones salientes',
    tables: ['store_config', 'admin_config', 'markets', 'audit_log', 'rate_limit_counters', 'domain_events', 'domain_event_deliveries',
      'webhook_endpoints', 'webhook_deliveries', 'api_keys', 'site_backups'],
    modules: ['queries/store-config', 'queries/admin-config', 'queries/markets', 'queries/audit', 'queries/rate-limit', 'queries/integrations',
      'lib/domain-events', 'platform/*'],
    api: ['queries/store-config', 'queries/admin-config', 'queries/markets', 'queries/audit', 'queries/rate-limit', 'queries/integrations',
      'lib/domain-events', 'platform/*'],
  },
}

/** Dominio dueño de un módulo (`kernel`, `orchestrator` o el nombre), o null. PURO. */
export function moduleOwner(mod, domains = DOMAINS) {
  if (KERNEL.includes(mod)) return 'kernel'
  if (ORCHESTRATORS[mod]) return 'orchestrator'
  for (const [name, d] of Object.entries(domains)) if (matches(mod, d.modules)) return name
  return null
}

/** ¿El módulo es parte de la API pública de su dominio? PURO. */
export function isPublicApi(mod, domain, domains = DOMAINS) {
  return matches(mod, domains[domain]?.api ?? [])
}

/** Dueño de una tabla, o null. PURO. */
export function tableOwner(table, domains = DOMAINS) {
  for (const [name, d] of Object.entries(domains)) if (d.tables.includes(table)) return name
  return null
}

function matches(mod, patterns) {
  return patterns.some((p) => (p.endsWith('/*') ? mod.startsWith(p.slice(0, -1)) : p === mod))
}
