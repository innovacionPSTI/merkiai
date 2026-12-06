/** HU-149 · Impuestos: GET → { classes, rules } */
import { NextResponse } from '@/lib/api-response'
import { listTaxClasses, listTaxRules } from '@merkiai/database'
import { requireIntegrations } from '@/lib/integrations-guard'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await requireIntegrations()
  if ('error' in g) return g.error
  const [classes, rules] = await Promise.all([listTaxClasses(g.db, g.user.tenantId), listTaxRules(g.db, g.user.tenantId)])
  return NextResponse.json({ classes, rules })
}
