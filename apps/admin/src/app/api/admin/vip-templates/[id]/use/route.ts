/** HU-296 · POST { starts_at, name? } → crea una campaña (o serie) desde la plantilla. */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { createCampaignFromTemplate, listCampaigns } from '@merkiai/database'
import { vipGuard } from '../../../vip-campaigns/_guard'

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await vipGuard()
  if ('error' in g) return g.error
  const id = Number((await params).id)
  const b = await req.json().catch(() => ({}))
  const startsAt = String(b.starts_at ?? '')
  if (!Number.isInteger(id) || !Number.isFinite(new Date(startsAt).getTime())) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
  try {
    const r = await createCampaignFromTemplate(g.db, g.adminUser.tenantId, id, startsAt, typeof b.name === 'string' && b.name.trim() ? b.name : undefined)
    return NextResponse.json({ id: r.id, occurrences: r.created, campaigns: await listCampaigns(g.db) }, { status: 201 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Error' }, { status: 400 })
  }
}
