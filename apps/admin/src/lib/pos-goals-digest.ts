/**
 * HU-526 · Envío del resumen de metas del POS por correo: a cada asesor con meta y
 * correo, su avance; a cada supervisor de sede (HU-524), sus sedes y asesores.
 * Lo usan el barrido diario (`/api/internal/pos/goals-digest`) y el botón
 * «Enviar ahora» del panel.
 */
import {
  listPosGoals, listLocationGoals, listPanelSupervisors, listPosOperators, listOperatorEmails,
  resolveEmailConfig, sendRawEmail, listMarkets, defaultMarket, safeLog, type EmailConfig,
} from '@merkiai/database'
import { renderAdvisorGoalDigest, renderSupervisorGoalDigest, operatorInScope } from '@merkiai/database/pos'
import { currencyDecimals, formatMoney } from '@merkiai/i18n'

type Db = Parameters<typeof listPosGoals>[0]
export interface GoalsDigestResult { advisors: number; supervisors: number; skipped: string | null; errors: number }

export async function sendGoalsDigest(db: Db, tenantId: string, period: string, final: boolean): Promise<GoalsDigestResult> {
  const out: GoalsDigestResult = { advisors: 0, supervisors: 0, skipped: null, errors: 0 }
  const ec = await resolveEmailConfig(db, tenantId).catch(() => null)
  if (!ec) return { ...out, skipped: 'La tienda no tiene correo configurado (Configuración → Correo).' }
  const cfg: EmailConfig = { apiKey: ec.apiKey, fromEmail: ec.fromEmail, storeName: ec.storeName ?? undefined, emailProvider: ec.provider ?? 'resend', credentials: ec.credentials }
  const storeName = ec.storeName ?? 'Tienda'
  const market = defaultMarket(await listMarkets(db, tenantId).catch(() => []))
  const currency = (market.currency || 'COP').toUpperCase()
  const money = (n: number) => formatMoney(n, { currency })

  const [rows, emails, supervisors, operators] = await Promise.all([
    listPosGoals(db, tenantId, period, currencyDecimals(currency)).catch(() => []),
    listOperatorEmails(db, tenantId),
    listPanelSupervisors(db, tenantId),
    listPosOperators(db, tenantId),
  ])
  const send = async (to: string, m: { subject: string; html: string }) => {
    try { await sendRawEmail(cfg, { to, ...m }); return true } catch (e) {
      out.errors++
      safeLog('error', 'pos.goals_digest', `tenant ${tenantId}`, { error: e instanceof Error ? e.message : String(e) })
      return false
    }
  }

  for (const row of rows) {
    const to = emails.get(row.operatorId)
    if (!to || !row.hasGoal || row.target <= 0) continue
    if (await send(to, renderAdvisorGoalDigest({ storeName, period, final, row, money }))) out.advisors++
  }

  if (supervisors.length) {
    const locs = await listLocationGoals(db, tenantId, period).catch(() => ({ rows: [], unassignedAdvisorTargets: 0 }))
    const opLocs = new Map(operators.map((o) => [o.id, o.location_ids]))
    for (const sup of supervisors) {
      const locations = locs.rows.filter((l) => sup.locationIds.includes(l.locationId))
      const advisors = rows.filter((r) => r.hasGoal && operatorInScope(opLocs.get(r.operatorId) ?? null, sup.locationIds))
      if (!locations.length && !advisors.length) continue
      if (await send(sup.email, renderSupervisorGoalDigest({ storeName, period, final, locations, advisors, money }))) out.supervisors++
    }
  }
  return out
}
