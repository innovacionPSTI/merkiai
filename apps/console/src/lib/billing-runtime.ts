/**
 * Ensamblaje de billing en el console (HU-440): repo sobre la BD de plataforma +
 * proveedor PayZen (env) + vault + mailer. Único punto con I/O real.
 */
import { createPayzenBillingProvider, type BillingProvider, type DunningPolicy, type SubscriptionStatus } from '@merkiai/tenancy'
import { platformDb } from './platform-db'
import { getSecretsVault } from './vault'
import { createBillingMailer } from './billing-email'
import type { BillingDeps, BillingRepo } from './billing'
import { makeBillingRepoRaw, listSubscriptionRows } from '@merkiai/database/platform/billing'

// HU-439 · el repo vive en @merkiai/database/platform/billing
export function makeBillingRepo(db: unknown): BillingRepo {
  return makeBillingRepoRaw(db) as BillingRepo
}

/** Proveedor PayZen desde env. Lanza si no está configurado (fail-closed). */
export function getBillingProvider(): BillingProvider {
  const shopId = process.env.PAYZEN_SHOP_ID
  const password = process.env.PAYZEN_PASSWORD
  if (!shopId || !password) throw new Error('[billing] PayZen no configurado: faltan PAYZEN_SHOP_ID / PAYZEN_PASSWORD')
  return createPayzenBillingProvider({ shopId, password, baseUrl: process.env.PAYZEN_API_URL || undefined })
}

/** Política de cobranza: env opcional sobre el default (3 intentos / 7 días). */
export function dunningFromEnv(): DunningPolicy | undefined {
  const a = Number(process.env.BILLING_DUNNING_MAX_ATTEMPTS)
  const g = Number(process.env.BILLING_DUNNING_GRACE_DAYS)
  if (!(a > 0) && !(g > 0)) return undefined
  return { maxAttempts: a > 0 ? a : 3, graceDays: g > 0 ? g : 7 }
}

export function getBillingDeps(): BillingDeps {
  return {
    repo: makeBillingRepo(platformDb()),
    provider: getBillingProvider(),
    vault: getSecretsVault(),
    mailer: createBillingMailer(),
    policy: dunningFromEnv(),
    log: (m, x) => console.error(m, x),
  }
}

export interface SubscriptionOverview {
  tenantId: string
  tenantName: string
  plan: string
  interval: 'monthly' | 'yearly'
  amountCents: number
  currency: string
  status: SubscriptionStatus
  currentPeriodEnd: string | null
  failedAttempts: number
  autoRenew: boolean
  hasPaymentMethod: boolean
}

/** Suscripciones de todos los tenants para la vista de la consola (sin secretos). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function listSubscriptionsOverview(db: any = platformDb()): Promise<SubscriptionOverview[]> {
  const data = await listSubscriptionRows(db)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).map((r: any) => ({
    tenantId: r.tenant_id as string,
    tenantName: (Array.isArray(r.tenants) ? r.tenants[0]?.name : r.tenants?.name) ?? r.tenant_id,
    plan: r.plan as string,
    interval: r.billing_interval as 'monthly' | 'yearly',
    amountCents: r.amount_cents as number,
    currency: r.currency as string,
    status: r.status as SubscriptionStatus,
    currentPeriodEnd: r.current_period_end as string | null,
    failedAttempts: r.failed_attempts as number,
    autoRenew: Boolean(r.provider_subscription_id),
    hasPaymentMethod: Boolean(r.payment_token_ref),
  }))
}
