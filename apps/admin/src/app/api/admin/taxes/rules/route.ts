/** HU-149 · Crear tarifa: POST { tax_class_id, country?, region?, rate, tax_name } */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { normalizeTaxRule, createTaxRule, logAudit } from '@merkiai/database'
import { requireIntegrations } from '@/lib/integrations-guard'

export async function POST(req: NextRequest) {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  const v = normalizeTaxRule((await req.json().catch(() => ({}))) as Record<string, unknown>)
  if ('error' in v) return NextResponse.json({ error: v.error }, { status: 400 })
  try {
    const rule = await createTaxRule(g.db, g.user.tenantId, v.value)
    await logAudit(g.db, { tenantId: g.user.tenantId, actorEmail: g.user.email, actorRole: g.user.role, action: 'tax.rule_create', entity: 'tax_rule', entityId: rule.id, summary: `${rule.tax_name} ${rule.rate} % · ${rule.country ?? 'todos'}${rule.region ? `/${rule.region}` : ''}` })
    return NextResponse.json({ rule }, { status: 201 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'No se pudo guardar' }, { status: 400 })
  }
}
