import { redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { PageHeader } from '@merkiai/ui'
import { getAdminUser } from '@/lib/auth'
import { requireAdminDb } from '@/lib/admin-context'
import type { NewsletterSubscriber } from '@merkiai/database'
import NewsletterClient from './NewsletterClient'
import { getAdminTx } from '@/lib/ui-locale'
import { listNewsletterSubscribers, listSegments, getExternalNewsletterSender } from '@merkiai/database'

export const metadata: Metadata = { title: 'Newsletter' }
export const dynamic = 'force-dynamic'

export default async function NewsletterPage() {
  const tx = await getAdminTx()
  const adminUser = await getAdminUser()
  if (
    !adminUser ||
    (adminUser.role !== 'super_admin' &&
      adminUser.role !== 'admin' &&
      adminUser.role !== 'gestor_tienda')
  ) {
    redirect('/no-autorizado')
  }

  const { db: supabase } = await requireAdminDb()
  // HU-163 · boletines desde una plataforma externa → el panel no envía.
  const externalSender = await getExternalNewsletterSender(supabase, adminUser.tenantId)
  const { data } = await listNewsletterSubscribers(supabase)

  const subscribers: NewsletterSubscriber[] = data ?? []
  // HU-141 · segmentos para enviar solo a una parte de los suscriptores.
  const segments = (await listSegments(supabase).catch(() => [])).map((s) => ({ id: s.id, name: s.name, type: s.type }))

  return (
    <div>
      <div className="mb-8">
        <PageHeader
          title={tx("Newsletter")}
          description="Gestiona suscriptores y envía campañas de correo a tu audiencia."
        />
      </div>
      <NewsletterClient initialSubscribers={subscribers} segments={segments} externalSender={externalSender} />
    </div>
  )
}
