/**
 * HU-439 · Repositorio de suscripciones del plan (billing de Merkiai) sobre la
 * BD de plataforma. La lógica de cobranza vive en la consola (`lib/billing.ts`).
 */
const SUB_COLS = 'tenant_id, plan, billing_interval, amount_cents, currency, status, provider_subscription_id, payment_token_ref, current_period_end, past_due_since, failed_attempts'

/* eslint-disable @typescript-eslint/no-explicit-any */
export function makeBillingRepoRaw(db: any) {
  const fail = (op: string, error: { message: string } | null) => { if (error) throw new Error(`[billing-repo] ${op}: ${error.message}`) }
  return {
    async insertEvent(e: { tenantId: string; provider: string; eventKey: string; type: string; amountCents?: number | null; currency?: string | null; payload?: unknown }) {
      const { error } = await db.from('billing_events').insert({
        tenant_id: e.tenantId, provider: e.provider, event_key: e.eventKey, type: e.type,
        amount_cents: e.amountCents, currency: e.currency, payload: e.payload ?? {},
      })
      if (error?.code === '23505') return 'duplicate'
      fail('insertEvent', error)
      return 'inserted'
    },
    async deleteEvent(provider: string, eventKey: string) {
      const { error } = await db.from('billing_events').delete().eq('provider', provider).eq('event_key', eventKey)
      fail('deleteEvent', error)
    },
    async getSubscription(tenantId: string) {
      const { data, error } = await db.from('subscriptions').select(SUB_COLS).eq('tenant_id', tenantId).maybeSingle()
      fail('getSubscription', error)
      return data ?? null
    },
    async upsertSubscription(row: Record<string, unknown>) {
      const { error } = await db.from('subscriptions').upsert({ ...row, updated_at: new Date().toISOString() }, { onConflict: 'tenant_id' })
      fail('upsertSubscription', error)
    },
    async setTenantStatus(tenantId: string, status: string) {
      const { error } = await db.from('tenants').update({ status }).eq('id', tenantId)
      fail('setTenantStatus', error)
    },
    async getTenantContact(tenantId: string) {
      const { data, error } = await db.from('tenants').select('name, owner_email, plan').eq('id', tenantId).maybeSingle()
      fail('getTenantContact', error)
      return data ? { name: data.name, email: data.owner_email ?? null, plan: data.plan } : null
    },
    async getPlan(key: string) {
      const { data, error } = await db.from('plans').select('key, name, price_cents, currency').eq('key', key).maybeSingle()
      fail('getPlan', error)
      return data ?? null
    },
    async listPastDue() {
      const { data, error } = await db.from('subscriptions').select(SUB_COLS).eq('status', 'past_due')
      fail('listPastDue', error)
      return data ?? []
    },
    async listEvents(tenantId: string, limit: number) {
      const { data, error } = await db.from('billing_events').select('type, amount_cents, currency, created_at')
        .eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(limit)
      fail('listEvents', error)
      return data ?? []
    },
  }
}

/** Suscripciones de todos los tenants con el nombre del tenant (vista de la consola). */
export async function listSubscriptionRows(db: any): Promise<any[]> {
  const { data, error } = await db.from('subscriptions')
    .select('tenant_id, plan, billing_interval, amount_cents, currency, status, current_period_end, failed_attempts, provider_subscription_id, payment_token_ref, tenants(name)')
    .order('status', { ascending: true })
  if (error) throw new Error(`[billing] listado: ${error.message}`)
  return data ?? []
}
/* eslint-enable @typescript-eslint/no-explicit-any */
