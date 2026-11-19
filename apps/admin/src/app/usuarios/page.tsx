import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { requireAdminDb } from '@/lib/admin-context'
import { getAdminUser } from '@/lib/auth'
import { ROLE_CONFIG } from '@/lib/roles'
import type { AdminRole } from '@/lib/roles'
import UsuariosClient from './UsuariosClient'
import { listTeamProfiles } from '@merkiai/database'

export const metadata: Metadata = { title: 'Usuarios' }
export const dynamic = 'force-dynamic'

export default async function UsuariosPage() {
  // super_admin y admin pueden gestionar usuarios
  const adminUser = await getAdminUser()
  const canManage = adminUser && ROLE_CONFIG[adminUser.role as AdminRole]?.canManageUsers
  if (!canManage) {
    redirect('/no-autorizado')
  }

  const { db: supabase } = await requireAdminDb()
  const { data: users } = await listTeamProfiles(supabase, ['super_admin', 'admin', 'vendedor', 'gestor_tienda'])

  return (
    <UsuariosClient
      users={users ?? []}
      currentUserEmail={adminUser.email}
    />
  )
}
