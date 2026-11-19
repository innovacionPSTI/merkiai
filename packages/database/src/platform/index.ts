/**
 * HU-439 · Capa de datos del PLANO DE PLATAFORMA (control plane / consola).
 *
 * Separada del plano de tienda (`@merkiai/database`): estas funciones reciben el
 * cliente de la BD de plataforma (service-role, solo consola). Importar por
 * submódulo: `@merkiai/database/platform/<modulo>`.
 */
export * as domainVerification from './domain-verification'
export * as customDomains from './custom-domains'
export * as domainService from './domain-service'
export * as platformSettings from './platform-settings'
export * as merkiaiPagos from './merkiai-pagos'
export * as secretStore from './secret-store'
export * as feeInvoices from './fee-invoices'
export * as billing from './billing'
export * as tenants from './tenants'
export * as tenantInfra from './tenant-infra'
