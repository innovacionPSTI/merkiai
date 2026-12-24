/** HU-161 · Lista de supresión de correo por tienda (tabla `email_suppressions`, migración e17/133). */
import type { Db } from '../client'
import { normalizeSuppressedEmail } from '../lib/email-suppression'

export type SuppressionReason = 'bounce' | 'complaint' | 'manual'
export type SuppressionSource = 'webhook' | 'smtp' | 'manual'
export interface EmailSuppression { id: number; email: string; reason: SuppressionReason; source: SuppressionSource; detail: string | null; created_at: string }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = (db: Db) => db as any
const MISSING = 'Para la lista de supresión aplica la migración e17/133_email_suppressions.'

/** Las direcciones de `emails` que están suprimidas (vacío si falta la migración: fail-open para no frenar el correo). */
export async function findSuppressed(db: Db, tenantId: string, emails: string[]): Promise<Set<string>> {
  const list = [...new Set(emails.map(normalizeSuppressedEmail).filter((e): e is string => !!e))]
  if (!list.length) return new Set()
  const { data, error } = await t(db).from('email_suppressions').select('email').eq('tenant_id', tenantId).in('email', list.slice(0, 500))
  if (error) return new Set()
  return new Set(((data ?? []) as Array<{ email: string }>).map((r) => r.email))
}

/** Agrega (o actualiza el motivo de) una dirección. Devuelve false si no es un correo válido. */
export async function addSuppression(db: Db, tenantId: string, input: { email: string; reason: SuppressionReason; source: SuppressionSource; detail?: string | null }): Promise<boolean> {
  const email = normalizeSuppressedEmail(input.email)
  if (!email) return false
  const { error } = await t(db).from('email_suppressions').upsert(
    { tenant_id: tenantId, email, reason: input.reason, source: input.source, detail: input.detail?.slice(0, 300) ?? null },
    { onConflict: 'tenant_id,email' })
  if (error) throw new Error(/email_suppressions/.test(error.message) ? MISSING : 'No se pudo guardar la dirección.')
  return true
}

export async function removeSuppression(db: Db, tenantId: string, id: number): Promise<void> {
  const { error } = await t(db).from('email_suppressions').delete().eq('tenant_id', tenantId).eq('id', id)
  if (error) throw new Error('No se pudo quitar la dirección.')
}

export async function listSuppressions(db: Db, tenantId: string, opts: { q?: string; limit?: number } = {}): Promise<{ rows: EmailSuppression[]; missing: boolean }> {
  let q = t(db).from('email_suppressions').select('id, email, reason, source, detail, created_at').eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(Math.min(500, opts.limit ?? 200))
  const term = (opts.q ?? '').trim().toLowerCase().replace(/[%,()]/g, '')
  if (term) q = q.ilike('email', `%${term}%`)
  const { data, error } = await q
  if (error) return { rows: [], missing: /email_suppressions/.test(error.message) }
  return { rows: (data ?? []) as EmailSuppression[], missing: false }
}
