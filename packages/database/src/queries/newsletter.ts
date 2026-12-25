/** HU-439 · Suscripción al newsletter de la tienda · HU-163 · baja y sincronización. */
import type { Db } from '../client'
import { recordConsent } from './customer-consents'
import { consentSourceForUnsubscribe, type ConsentSource } from '../lib/consents'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any

/**
 * Suscribe (o reactiva) un email en el tenant. `wasAlreadyActive` permite no
 * reenviar la confirmación a quien ya estaba suscrito. Lanza si falla el upsert.
 */
export async function subscribeNewsletter(tenantId: string, email: string, db: Db, source: ConsentSource = 'sitio'): Promise<{ wasAlreadyActive: boolean }> {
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
  // HU-163 · al reactivarse se limpia la baja anterior (sin la migración 134 se ignora).
  if (existing && existing.active === false) {
    await t(db).from('newsletter_subscribers').update({ unsubscribed_at: null, unsubscribe_source: null }).eq('tenant_id', tenantId).eq('email', email).then(() => undefined, () => undefined)
  }
  // HU-527 · historial de consentimiento (best-effort; sin la migración 137 se omite).
  await recordConsent(db, tenantId, { email, channel: 'newsletter', granted: true, source })
  return { wasAlreadyActive: existing?.active === true }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUnsubscribeToken = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)

/** Suscriptor por su token de baja (para mostrar el correo enmascarado). */
export async function findSubscriberByToken(db: Db, tenantId: string, token: string): Promise<{ email: string; active: boolean } | null> {
  if (!isUnsubscribeToken(token)) return null
  const { data, error } = await t(db).from('newsletter_subscribers').select('email, active').eq('tenant_id', tenantId).eq('unsubscribe_token', token).maybeSingle()
  if (error || !data) return null
  return data as { email: string; active: boolean }
}

/** Da de baja (idempotente). Devuelve el correo afectado o null si no existe. */
export async function unsubscribeNewsletter(db: Db, tenantId: string, by: { token: string } | { email: string }, source: 'site' | 'provider' | 'admin', consentSource?: ConsentSource): Promise<string | null> {
  let q = t(db).from('newsletter_subscribers').select('email, active').eq('tenant_id', tenantId)
  if ('token' in by) { if (!isUnsubscribeToken(by.token)) return null; q = q.eq('unsubscribe_token', by.token) }
  else q = q.eq('email', by.email.trim().toLowerCase())
  const { data, error } = await q.maybeSingle()
  if (error || !data) return null
  const row = data as { email: string; active: boolean }
  if (row.active) {
    const { error: e2 } = await t(db).from('newsletter_subscribers').update({ active: false, unsubscribed_at: new Date().toISOString(), unsubscribe_source: source }).eq('tenant_id', tenantId).eq('email', row.email)
    if (e2) {
      // Sin la migración 134: al menos se desactiva.
      const { error: e3 } = await t(db).from('newsletter_subscribers').update({ active: false }).eq('tenant_id', tenantId).eq('email', row.email)
      if (e3) throw new Error('No se pudo procesar la baja.')
    }
  }
  await recordConsent(db, tenantId, { email: row.email, channel: 'newsletter', granted: false, source: consentSource ?? consentSourceForUnsubscribe(source) })
  return row.email
}

/** Tokens de baja de los correos dados (vacío si falta la migración 134 o falla la consulta). */
export async function subscriberUnsubscribeTokens(db: Db, tenantId: string, emails: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  try {
    for (let i = 0; i < emails.length; i += 500) {
      const { data, error } = await t(db).from('newsletter_subscribers').select('email, unsubscribe_token').eq('tenant_id', tenantId).in('email', emails.slice(i, i + 500))
      if (error) return out
      for (const r of (data ?? []) as Array<{ email: string; unsubscribe_token: string | null }>) if (r.unsubscribe_token) out.set(r.email, r.unsubscribe_token)
    }
  } catch { /* sin tokens: el boletín sale sin enlace personal */ }
  return out
}

/** Enlace de baja de un suscriptor. PURA. */
export function unsubscribeUrl(siteUrl: string | null | undefined, token: string | null): string | null {
  const base = (siteUrl ?? '').replace(/\/$/, '')
  return base && token && isUnsubscribeToken(token) ? `${base}/newsletter/baja?t=${token}` : null
}

/**
 * Evento de baja enviado por la plataforma de newsletter (webhook entrante). PURA.
 *   Mailchimp: form-urlencoded `type=unsubscribe&data[email]=…` (también `cleaned`).
 *   Beehiiv:   JSON `{ event_type: 'subscription.deleted' | 'subscription.unsubscribed', data: { email } }`.
 *   Brevo:     JSON `{ event: 'unsubscribed', email }`.
 */
export function parseNewsletterUnsubscribe(contentType: string, body: string): string | null {
  const norm = (e: unknown) => { const s = typeof e === 'string' ? e.trim().toLowerCase() : ''; return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) ? s : null }
  if (/application\/x-www-form-urlencoded/i.test(contentType)) {
    const p = new URLSearchParams(body)
    const type = p.get('type')
    return type === 'unsubscribe' || type === 'cleaned' ? norm(p.get('data[email]')) : null
  }
  let j: Record<string, unknown>
  try { j = JSON.parse(body) as Record<string, unknown> } catch { return null }
  const ev = String(j.event_type ?? j.event ?? j.type ?? '').toLowerCase()
  if (['subscription.deleted', 'subscription.unsubscribed', 'unsubscribed', 'unsubscribe'].includes(ev)) {
    const d = (j.data ?? {}) as Record<string, unknown>
    return norm(d.email ?? j.email)
  }
  return null
}

/** HU-527 · ¿El correo está suscrito al boletín? (false ante error). */
export async function isNewsletterActive(db: Db, tenantId: string, email: string): Promise<boolean> {
  const { data, error } = await t(db).from('newsletter_subscribers').select('active').eq('tenant_id', tenantId).eq('email', email.trim().toLowerCase()).maybeSingle()
  return !error && (data as { active?: boolean } | null)?.active === true
}
