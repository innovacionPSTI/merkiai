import { getAdminUser } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { requireAdminDb } from '@/lib/admin-context'
import NavClient from './NavClient'
import { T } from '@merkiai/ui'
import Link from 'next/link'
import { listNavItems, listSubportals, subportalScopeFor } from '@merkiai/database'
import { getTenantEntitlements } from '@/lib/entitlements'
import { resolveFeature, FEATURES } from '@merkiai/tenancy'

export const dynamic = 'force-dynamic'

export default async function NavPage({ searchParams }: { searchParams?: Promise<{ subportal?: string }> }) {
  const sp = (await searchParams) ?? {}
  try {
    await getAdminUser()
  } catch {
    redirect('/sign-in')
  }

  const { db: supabase, adminUser } = await requireAdminDb()
  const allItems = (await listNavItems(supabase)) ?? []
  // E23 · HU-341 · un menú por ámbito: portal principal o cada sub-portal.
  const { entitlements } = await getTenantEntitlements().catch(() => ({ entitlements: null }))
  const subportals = resolveFeature(entitlements, FEATURES.SUBPORTALS) ? await listSubportals(supabase).catch(() => []) : []
  const scope = subportals.length ? await subportalScopeFor(supabase, adminUser.tenantId, adminUser).catch(() => null) : null
  const choices = subportals.filter((x) => !scope || scope.includes(x.key))
  const current = choices.find((x) => x.key === sp.subportal)?.key ?? (scope ? choices[0]?.key ?? null : null)
  if (scope && !current) redirect('/no-autorizado')
  const navItems = allItems.filter((n) => ((n as { subportal_key?: string | null }).subportal_key ?? null) === current)

  return (
    <div className="max-w-3xl mx-auto py-8 px-4">
      <div className="mb-6">
        <h1 className="font-display text-2xl text-brand-primary"><T>Navegación</T></h1>
        <p className="font-brand text-sm text-brand-primary/50 mt-1">
          <T>Configura los ítems del menú principal. Los cambios se reflejan de inmediato en el sitio.</T>
        </p>
      </div>
      {choices.length > 0 && (
        <nav aria-label="Ámbito del menú" className="mb-4 flex flex-wrap gap-2">
          {!scope && <Link href="/nav" className={`rounded-full border px-3 py-1 text-sm ${current === null ? 'border-brand-primary bg-brand-primary text-white' : 'border-gray-300 text-gray-700'}`}><T>Portal principal</T></Link>}
          {choices.map((x) => <Link key={x.key} href={`/nav?subportal=${encodeURIComponent(x.key)}`} className={`rounded-full border px-3 py-1 text-sm ${current === x.key ? 'border-brand-primary bg-brand-primary text-white' : 'border-gray-300 text-gray-700'}`}>{x.label}</Link>)}
        </nav>
      )}
      <NavClient key={current ?? 'root'} initialItems={navItems} subportalKey={current} />
    </div>
  )
}
