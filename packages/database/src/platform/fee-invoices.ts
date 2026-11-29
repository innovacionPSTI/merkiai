/**
 * HU-439 · Repositorio de cuentas de cobro de comisiones (Merkiai Pagos) sobre
 * la BD de plataforma. La lógica de causación/cobro vive en la consola
 * (`apps/console/src/lib/fee-collection.ts`).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const INV_COLS = 'id, tenant_id, period, amount_cents, currency, status, attempts, last_attempt_at'

export function makeFeeInvoiceRepo(db: any) {
  const fail = (op: string, error: { message: string } | null) => { if (error) throw new Error(`[fee-repo] ${op}: ${error.message}`) }
  return {
    async listUninvoicedFees(before: string) {
      const { data, error } = await db.from('payment_fees').select('id, tenant_id, fee_cents').eq('status', 'accrued').is('invoice_id', null).lt('created_at', before)
      fail('listUninvoicedFees', error)
      return data ?? []
    },
    async getInvoice(tenantId: string, period: string) {
      const { data, error } = await db.from('fee_invoices').select(INV_COLS).eq('tenant_id', tenantId).eq('period', period).maybeSingle()
      fail('getInvoice', error)
      return data ?? null
    },
    async createInvoice(tenantId: string, period: string) {
      const { data, error } = await db.from('fee_invoices').insert({ tenant_id: tenantId, period }).select(INV_COLS).single()
      if (error?.code === '23505') {
        const again = await this.getInvoice(tenantId, period)
        if (again) return again
      }
      fail('createInvoice', error)
      return data
    },
    async attachFees(invoiceId: number, feeIds: number[]) {
      const { error } = await db.from('payment_fees').update({ invoice_id: invoiceId, status: 'invoiced' }).in('id', feeIds)
      fail('attachFees', error)
      const { data, error: e2 } = await db.from('payment_fees').select('fee_cents').eq('invoice_id', invoiceId)
      fail('sumFees', e2)
      const total = (data ?? []).reduce((s: number, r: any) => s + r.fee_cents, 0)
      const { error: e3 } = await db.from('fee_invoices').update({ amount_cents: total, updated_at: new Date().toISOString() }).eq('id', invoiceId)
      fail('setAmount', e3)
      return total
    },
    async listChargeable(maxAttempts: number, retryBefore: string) {
      const { data, error } = await db.from('fee_invoices').select(INV_COLS).in('status', ['pending', 'failed']).lt('attempts', maxAttempts)
        .or(`last_attempt_at.is.null,last_attempt_at.lt.${retryBefore}`)
      fail('listChargeable', error)
      return data ?? []
    },
    async updateInvoice(id: number, patch: Record<string, unknown>) {
      const { error } = await db.from('fee_invoices').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)
      fail('updateInvoice', error)
    },
    async markFeesCharged(invoiceId: number) {
      const { error } = await db.from('payment_fees').update({ status: 'charged' }).eq('invoice_id', invoiceId)
      fail('markFeesCharged', error)
    },
    async getPaymentTokenRef(tenantId: string) {
      const { data, error } = await db.from('subscriptions').select('payment_token_ref').eq('tenant_id', tenantId).maybeSingle()
      fail('getPaymentTokenRef', error)
      return data?.payment_token_ref ?? null
    },
  }
}

export async function listRecentFeeInvoiceRows(db: any, limit = 30): Promise<any[]> {
  const { data, error } = await db.from('fee_invoices').select(`${INV_COLS}, last_error, tenants(name)`).order('created_at', { ascending: false }).limit(limit)
  if (error) throw new Error(`[fee-repo] listRecent: ${error.message}`)
  return (data ?? []).map((r: any) => ({
    ...r,
    tenantName: (Array.isArray(r.tenants) ? r.tenants[0]?.name : r.tenants?.name) ?? r.tenant_id,
    lastError: r.last_error ?? null,
  }))
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Últimas cuentas de cobro de comisiones de un tenant. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function listTenantFeeInvoices(db: any, tenantId: string, limit = 6): Promise<Array<{ period: string; amount_cents: number; currency: string; status: string }>> {
  const { data } = await db.from('fee_invoices').select('period, amount_cents, currency, status').eq('tenant_id', tenantId).order('period', { ascending: false }).limit(limit)
  return data ?? []
}
