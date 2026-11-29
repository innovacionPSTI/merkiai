/**
 * HU-296 · Plantillas de campaña VIP.
 *   GET                          → plantillas
 *   POST { campaign_id, name? }  → guarda una campaña como plantilla
 */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { listCampaignTemplates, saveCampaignAsTemplate } from '@merkiai/database'
import { vipGuard } from '../vip-campaigns/_guard'

export async function GET() {
  const g = await vipGuard()
  if ('error' in g) return g.error
  return NextResponse.json({ templates: await listCampaignTemplates(g.db) })
}

export async function POST(req: NextRequest) {
  const g = await vipGuard()
  if ('error' in g) return g.error
  const b = await req.json().catch(() => ({}))
  const campaignId = Number(b.campaign_id)
  if (!Number.isInteger(campaignId)) return NextResponse.json({ error: 'campaign_id inválido' }, { status: 400 })
  try {
    const template = await saveCampaignAsTemplate(g.db, g.adminUser.tenantId, campaignId, typeof b.name === 'string' ? b.name : undefined)
    return NextResponse.json({ template }, { status: 201 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Error' }, { status: 400 })
  }
}
