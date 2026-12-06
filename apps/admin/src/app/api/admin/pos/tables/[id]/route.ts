/** E25 · HU-424 · Retirar una mesa: DELETE */
import { NextRequest } from 'next/server'
import { NextResponse } from '@/lib/api-response'
import { deletePosTable } from '@merkiai/database'
import { requirePos } from '@/lib/pos-guard'

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await requirePos(true)
  if ('error' in g) return g.error
  const id = Number((await params).id)
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'Mesa inválida' }, { status: 400 })
  await deletePosTable(g.db, g.user.tenantId, id)
  return NextResponse.json({ ok: true })
}
