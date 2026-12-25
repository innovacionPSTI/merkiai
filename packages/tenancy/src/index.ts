/**
 * @merkiai/tenancy — contexto multi-tenant, emisión de JWT con claim tenant_id,
 * clientes Supabase (plano de tienda vs control plane) y connection factory por
 * `db_ref`. Ver ADR-001 y `PRODUCT_BACKLOG.md → Detalle E17`.
 *
 * Estado: PoC del spike HU-171. No cablear a producción hasta cerrar el ADR.
 */
export type {
  IsolationTier,
  TenantRecord,
  TenantContext,
  TenantJwtClaims,
  SupabaseRole,
} from './types'

export { mintTenantJwt, verifyTenantJwt, tenantSigningKeyFromEnv, isJwkMaterial } from './jwt'
export type { MintTenantJwtParams } from './jwt'

export {
  MissingTenantContextError,
  normalizeHost,
  resolveTenantByHost,
  assertTenantContext,
} from './context'
export type { TenantResolver } from './context'

export { createTenantClient, createPlatformClient } from './client'
export type { TenantClientOptions, PlatformClientOptions } from './client'

export { parseMfaPolicy, mfaPending } from './mfa'
export type { MfaPolicy } from './mfa'

export { withTenant, buildJwtClaims } from './with-tenant'
// HU-520 · host confiable (solo `Host`, https).
export { trustedHost, trustedProto, trustedOrigin, normalizeRequestHost, forwardedHostMismatch, isLocalHost } from './trusted-host'
// HU-198 · contexto de tenant firmado entre procesos.
export { signTenantContext, verifyTenantContext, signTenantContexts, verifyTenantContexts, TENANT_CONTEXT_HEADER } from './tenant-context-token'
export type { TenantContextClaims } from './tenant-context-token'
export type { SqlClient, DbRole, TenantContextOptions } from './with-tenant'

export { createRoutedTenantClient, createControlPlaneTargetResolver, rewriteUrl } from './routed-client'
export type { RoutedTarget, TargetResolver, RoutedClientOptions, ControlPlaneResolverOptions } from './routed-client'

export { resolveDbTarget, buildTenantClientOptions } from './factory'
export type { DbTarget, DbTargetRegistry } from './factory'

export {
  SHARED_DB_REF,
  isActiveInfraConfig,
  assertInfraConfig,
  vaultPendingResolver,
  toDbTarget,
  buildDedicatedRegistry,
  buildDbTargetRegistry,
} from './infra-config'
export type {
  TenantInfraConfig,
  InfraConfigStatus,
  DedicatedSecrets,
  SecretResolver,
} from './infra-config'

export { EnvelopeVault, InMemoryVault, makeSecretResolver } from './vault'
export type { SecretsVault, KmsPort, SecretStore, SecretRecord } from './vault'

export type { IdentityProvider, IdentityUser } from './identity'

export {
  hasFeature, withinLimit, limitOf,
  resolveFeature, resolveLimit, featureAllowed, cheapestPlanWith, featuresNotIncluded,
  requireFeature, enforceLimit,
  EntitlementError,
  entitlementDef,
  ENTITLEMENTS_CATALOG, FEATURES, LIMITS,
  ADMIN_SECTIONS, STAFF_ROLES, effectiveSectionsForRole,
} from './entitlements'
export type { PlanEntitlements, EntitlementDef, EntitlementKind, AdminSectionDef, PublicPlan } from './entitlements'

export { applyBillingEvent, nextPeriodEnd, shouldSuspend, DEFAULT_DUNNING } from './billing'
export type {
  SubscriptionStatus, BillingInterval, SubscriptionState, DunningPolicy, BillingEvent, BillingEffect,
  BillingTransition, BillingProvider, NormalizedBillingWebhook,
} from './billing'
export { createPayzenBillingProvider, verifyPayzenIpn, payzenSignature, payzenRrule, normalizePayzenAnswer } from './billing-payzen'
export type { PayzenConfig } from './billing-payzen'

export { escapeHtml, safeJsonForScript, safeReturnPath, safeFromName, isCrossSiteMutation, sniffImageType } from './security'
