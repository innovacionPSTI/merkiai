import { NextResponse } from '@/lib/api-response'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { listNewsletterSubscribers } from '@merkiai/database'

async function requireAdmin() {
  const user = await getAdminUser()
  if (!user) return { user: null, error: NextResponse.json({ error: 'No autorizado' }, { status: 401 }) }
  if (user.role !== 'super_admin' && user.role !== 'admin' && user.role !== 'gestor_tienda') {
    return { user: null, error: NextResponse.json({ error: 'Permisos insuficientes' }, { status: 403 }) }
  }
  return { user, error: null }
}

/** GET /api/admin/newsletter — lista de suscriptores */
export async function GET() {
  const { user, error } = await requireAdmin()
  if (error) return error

  const supabase = getAdminDb(user!.tenantId)
  const { data, error: dbError } = await listNewsletterSubscribers(supabase)

  if (dbError) return NextResponse.json({ error: dbError.message }, { status: 500 })
  return NextResponse.json({ subscribers: data ?? [] })
}
