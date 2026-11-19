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
 * Cada función movida en HU-439 se agrega a `REAL_DATA_FNS`.
 */
export const REAL_DATA_FNS = [
  // pedidos
  'findOrderByNumber', 'updateOrderByNumber', 'patchOrderByNumber', 'patchOrderById',
  'findOrderById', 'updateOrderById', 'listAdminOrders', 'listShippedOrdersWithShipment', 'sanitizeSearchTerm',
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
  'getAdminDashboardData', 'getSellerDashboardData', 'getContentDashboardData',
  // productos (admin)
  'getProductWithRelations', 'getProductSlug', 'updateProduct', 'insertProduct', 'countTenantProducts',
  'deleteProductWithVariants', 'deleteVariant', 'getVariantStockMap', 'upsertVariants', 'insertVariants', 'listProductsForExport',
] as const

declare const jest: { requireActual<T>(m: string): T }

/** Implementaciones reales de las funciones de datos de HU-439. */
export function realDataFns(): Record<string, unknown> {
  const actual = jest.requireActual<Record<string, unknown>>('./index')
  return Object.fromEntries(REAL_DATA_FNS.map((n) => [n, actual[n]]))
}
