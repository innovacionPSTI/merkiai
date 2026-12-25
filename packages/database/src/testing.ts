/**
 * HU-439 · Utilidad SOLO para pruebas de las apps.
 *
 * Las pruebas de rutas suelen simular `@merkiai/database` entero y un cliente
 * Supabase falso. Al mover consultas de las apps a funciones de este paquete,
 * esas funciones deben correr con su código REAL sobre el cliente falso (así la
 * prueba sigue verificando la cadena de consulta). Uso dentro del mock:
 *
 *   jest.mock('@merkiai/database', () => ({
 *     ...require('@merkiai/database/testing').realDataFns(),
 *     getStoreConfig: jest.fn(), // simulaciones propias de la prueba
 *   }))
 *
 * Los módulos NUEVOS de HU-439 van completos en `REAL_DATA_MODULES`; las
 * funciones agregadas a módulos existentes se listan en `REAL_DATA_FNS`.
 */
export const REAL_DATA_FNS = [
  // pedidos
  'findOrderByNumber', 'updateOrderByNumber', 'patchOrderByNumber', 'patchOrderById',
  'findOrderById', 'updateOrderById', 'listAdminOrders', 'listShippedOrdersWithShipment', 'sanitizeSearchTerm',
  'setOrderAttribution', 'recordOrderPayment', 'orderPaymentPatch', 'claimOrderStock', 'assignGuestOrdersToCustomer',
  'insertOrderRow', 'patchTenantOrder', 'patchCustomerRow', 'insertCustomerRow', 'recordLoyaltyEntry', 'setProductTaxClass',
  'isSafeShipmentRef', 'findOrderTenantByShipment', 'updateOrderStatusByShipment',
  // clientes y direcciones
  'findCustomerIdByStackId', 'findCustomerIdByEmail', 'findCustomerIdForUser', 'findCustomerByEmail', 'getCustomerContact',
  'getCustomerProfile', 'updateCustomerProfile', 'findCustomerProfileForUser', 'upsertCustomerByEmail',
  'saveCheckoutAddressIfNew', 'listCustomerAddresses', 'clearDefaultAddress', 'insertCustomerAddress',
  'customerOwnsAddress', 'updateCustomerAddress', 'deleteCustomerAddress',
  // precios, canje, cartera, newsletter, idiomas, config, inventario
  'getVariantPrices', 'getVariantPricesWithCategory', 'getBundlePrices', 'clearRedemptionIdempotency',
  'findReceivableDocumentForPayment', 'getDocumentBalance', 'listTenantsWithOpenReceivables', 'listPastDueOpenDocumentIds',
  'subscribeNewsletter', 'findIdBySlugInAnyLocale', 'getBaseSlug', 'listTranslatedSlugs',
  'getStoreEmailSettings', 'linkLocationToParty', 'getProductionOrderOutput',
  'findTenantProfile', 'updateTenantProfile', 'insertProfile', 'listProfilesByEmail', 'getProfileUiLocale', 'setProfilesUiLocale',
  'getAdminDashboardData', 'getSellerDashboardData', 'getContentDashboardData',
  'safeLog', 'redactForLog', 'redactString',
  // productos (admin)
  'getProductWithRelations', 'getProductSlug', 'updateProduct', 'insertProduct', 'countTenantProducts',
  'deleteProductWithVariants', 'deleteVariant', 'getVariantStockMap', 'upsertVariants', 'insertVariants', 'listProductsForExport',
  'listProductsForImport', 'patchProduct', 'deleteProduct', 'updateVariant', 'patchProducts', 'deleteProductsWithVariants', 'listCategoryNames',
] as const

/** Módulos creados en HU-439: se exponen completos. */
export const REAL_DATA_MODULES = [
  './queries/customer-addresses', './queries/variant-prices', './queries/newsletter', './queries/dashboard',
  './queries/admin-products', './queries/admin-categories', './queries/admin-content', './queries/admin-users', './queries/admin-lookups', './queries/admin-cms', './queries/admin-site-snapshot', './queries/abandoned-carts', './queries/pickup', './queries/content-revisions', './queries/fulfillment-routing', './queries/vip-recurrence', './queries/web-vitals', './queries/retention', './queries/customer-privacy', './queries/forms', './queries/requests', './queries/certificates', './queries/marketing', './queries/memberships', './queries/portal', './queries/einvoicing', './queries/taxes', './lib/checkout-pricing', './queries/stock-traces', './queries/customer-consents', './lib/consents',
] as const

declare const jest: { requireActual<T>(m: string): T }

/** Implementaciones reales de las funciones de datos de HU-439. */
export function realDataFns(): Record<string, unknown> {
  const actual = jest.requireActual<Record<string, unknown>>('./index')
  const out: Record<string, unknown> = Object.fromEntries(REAL_DATA_FNS.map((n) => [n, actual[n]]))
  for (const m of REAL_DATA_MODULES) {
    let mod: Record<string, unknown> = {}
    try { mod = jest.requireActual<Record<string, unknown>>(m) } catch { continue }
    for (const [k, v] of Object.entries(mod)) if (typeof v === 'function') out[k] = v
  }
  return out
}
