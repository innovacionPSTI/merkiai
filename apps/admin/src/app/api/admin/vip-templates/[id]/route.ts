/** HU-296 · DELETE una plantilla de campaña VIP. */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { deleteCampaignTemplate } from '@merkiai/database'
import { vipGuard } from '../../vip-campaigns/_guard'

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await vipGuard()
  if ('error' in g) return g.error
  const id = Number((await params).id)
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'id inválido' }, { status: 400 })
  await deleteCampaignTemplate(g.db, id)
  return NextResponse.json({ ok: true })
}
