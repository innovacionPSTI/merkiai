/**
 * HU-166 · Facturación electrónica (panel).
 *   GET → { settings, ranges (con estado), overview, provider, providers }
 *   PUT { …datos fiscales } → { settings }
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import {
  getFiscalSettings, saveFiscalSettings, normalizeFiscalSettings, listNumberingRanges, rangeStatus, getFiscalOverview,
  getActiveInstance, providersFor, logAudit,
} from '@merkiai/database'
import { requireIntegrations } from '@/lib/integrations-guard'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  const tenantId = g.user.tenantId
  const [settings, ranges, overview, active] = await Promise.all([
    getFiscalSettings(g.db, tenantId),
    listNumberingRanges(g.db, tenantId).catch(() => []),
    getFiscalOverview(g.db, tenantId).catch(() => null),
    getActiveInstance(g.db, tenantId, 'invoicing').catch(() => null),
  ])
  return NextResponse.json({
    settings,
    ranges: ranges.map((r) => ({ ...r, status: rangeStatus(r) })),
    overview,
    provider: active ? { provider: active.provider, environment: active.environment } : null,
    providers: providersFor('invoicing').map((p) => ({ provider: p.provider, label: p.label, description: p.description })),
    production: process.env.VERCEL_ENV === 'production',
  })
}

export async function PUT(req: NextRequest) {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  const v = normalizeFiscalSettings((await req.json().catch(() => ({}))) as Record<string, unknown>)
  if ('error' in v) return NextResponse.json({ error: v.error }, { status: 400 })
  await saveFiscalSettings(g.db, g.user.tenantId, v.value)
  await logAudit(g.db, {
    tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role,
    action: 'einvoicing.settings_update', entity: 'fiscal_settings', summary: v.value.enabled ? 'Facturación electrónica actualizada (activa)' : 'Facturación electrónica actualizada (inactiva)',
    metadata: { enabled: v.value.enabled, autoEmit: v.value.autoEmit, taxId: v.value.taxId },
  })
  return NextResponse.json({ settings: v.value })
}
