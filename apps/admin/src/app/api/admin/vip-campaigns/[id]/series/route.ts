/** HU-296 · DELETE: detiene la serie recurrente (cancela las ocurrencias futuras). */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { cancelSeries, listCampaigns } from '@merkiai/database'
import { vipGuard } from '../../_guard'

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await vipGuard()
  if ('error' in g) return g.error
  const id = Number((await params).id)
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'id inválido' }, { status: 400 })
  const cancelled = await cancelSeries(g.db, id)
  return NextResponse.json({ cancelled, campaigns: await listCampaigns(g.db) })
}
