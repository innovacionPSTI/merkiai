import { getAdminUser } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { requireAdminDb } from '@/lib/admin-context'
import { FEATURES as FLAGS } from '@/lib/features'
import { getTenantEntitlements } from '@/lib/entitlements'
import { resolveFeature, FEATURES } from '@merkiai/tenancy'
import ContenidoClient from './ContenidoClient'
import { T } from '@merkiai/ui'
import { getContentTree } from '@merkiai/database'

export const dynamic = 'force-dynamic'

export default async function ContenidoPage() {
  try {
    await getAdminUser()
  } catch {
    redirect('/sign-in')
  }

  // HU-368 · con el Constructor disponible, "Páginas" se unificó en él → redirige.
  const { entitlements } = await getTenantEntitlements().catch(() => ({ entitlements: null }))
  if (FLAGS.pageBuilder || resolveFeature(entitlements, FEATURES.PAGE_BUILDER)) {
    redirect('/constructor')
  }

  const { db: supabase } = await requireAdminDb()
  const { pages, navItems, sections, items } = await getContentTree(supabase)

  return (
    <div className="h-[calc(100vh-4rem)] flex flex-col">
      <div className="px-6 py-4 border-b border-gray-100">
        <h1 className="font-display text-xl text-brand-primary"><T>Contenido</T></h1>
        <p className="font-brand text-xs text-brand-primary/50 mt-0.5">
          <T>Gestiona la navegación, las páginas y sus secciones desde un solo lugar.</T>
        </p>
      </div>
      <ContenidoClient
        initialPages={pages ?? []}
        initialNavItems={navItems ?? []}
        initialSections={sections ?? []}
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        initialItems={(items ?? []) as any[]}
      />
    </div>
  )
}
