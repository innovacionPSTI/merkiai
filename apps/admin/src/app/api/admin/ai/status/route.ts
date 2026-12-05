/** ¿La IA está disponible para la tienda del usuario? (para mostrar los botones). */
import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { aiAvailableForTenant } from '@/lib/ai-context'

export const dynamic = 'force-dynamic'

export async function GET() {
  const adminUser = await getAdminUser()
  if (!adminUser) return NextResponse.json({ available: false }, { status: 401 })
  return NextResponse.json({ available: await aiAvailableForTenant(adminUser.tenantId).catch(() => false) })
}
