/** HU-439 · Suscripción al newsletter de la tienda. */
import type { Db } from '../client'

/**
 * Suscribe (o reactiva) un email en el tenant. `wasAlreadyActive` permite no
 * reenviar la confirmación a quien ya estaba suscrito. Lanza si falla el upsert.
 */
export async function subscribeNewsletter(tenantId: string, email: string, db: Db): Promise<{ wasAlreadyActive: boolean }> {
  const { data: existing } = await db
    .from('newsletter_subscribers')
    .select('active')
    .eq('email', email)
    .eq('tenant_id', tenantId)
    .maybeSingle()
  const { error } = await db
    .from('newsletter_subscribers')
    .upsert({ email, active: true, tenant_id: tenantId } as never, { onConflict: 'tenant_id,email' })
  if (error) throw error
  return { wasAlreadyActive: existing?.active === true }
}
