/**
 * HU-127 · Registro de revisiones de páginas tras cada cambio del CMS.
 * Mejor esfuerzo: nunca rompe el guardado (si la migración e17/85 no corrió o
 * falla la foto, el cambio ya quedó guardado y solo se omite la revisión).
 */
import { capturePageRevision, pageKeyOfSection, pageKeyOfItem, safeLog, type Db, type RevisionReason } from '@merkiai/database'

export type RevisionTarget = { pageKey?: string | null; sectionId?: number | null; itemId?: number | null }

/** Resuelve la página afectada (útil ANTES de borrar una sección/ítem). */
export async function resolveRevisionPage(db: Db, target: RevisionTarget): Promise<string | null> {
  try {
    if (target.pageKey) return target.pageKey
    if (target.sectionId) return await pageKeyOfSection(db, target.sectionId)
    if (target.itemId) return await pageKeyOfItem(db, target.itemId)
  } catch { /* sin página */ }
  return null
}

export async function recordPageRevision(
  db: Db,
  user: { tenantId: string; email: string },
  target: RevisionTarget,
  reason: RevisionReason = 'edit',
): Promise<void> {
  const pageKey = await resolveRevisionPage(db, target)
  if (!pageKey) return
  try {
    await capturePageRevision(db, user.tenantId, pageKey, { author: user.email, reason })
  } catch (e) {
    safeLog('warn', 'cms.revision', `no se registró la revisión de ${pageKey}`, { error: e instanceof Error ? e.message : String(e) })
  }
}
