import { getAdminUser } from '@/lib/auth'
import PreviewButton from './PreviewButton'
import { redirect } from 'next/navigation'
import { requireAdminDb } from '@/lib/admin-context'
import { FEATURES as FLAGS } from '@/lib/features'
import { getTenantEntitlements } from '@/lib/entitlements'
import { getOnboardingOptions } from '@/lib/onboarding'
import { resolveFeature, resolveLimit, featureAllowed, FEATURES, LIMITS } from '@merkiai/tenancy'
import ConstructorClient from '@/components/constructor/ConstructorClient'
import { T } from '@merkiai/ui'
import { listPagesForBuilder, getStoreConfigRow, listSubportals, subportalScopeFor } from '@merkiai/database'
import FeatureLocked from '@/components/FeatureLocked'

export const dynamic = 'force-dynamic'

/**
 * Constructor de páginas (HU-218.3 → HU-350 hub). Acceso: entitlement
 * `page_builder` del plan (HU-359) **o** el flag técnico legacy `pageBuilder`
 * (graduación sin pérdida de funcionalidad, AC-5). Convive con `/contenido`.
 */
export default async function ConstructorPage({ searchParams }: { searchParams?: Promise<{ subportal?: string; page?: string }> }) {
  const sp = (await searchParams) ?? {}
  try {
    await getAdminUser()
  } catch {
    redirect('/sign-in')
  }

  // HU-359 · entitlements del plan (fail-open: sin control-plane → defaults del catálogo).
  const { entitlements } = await getTenantEntitlements().catch(() => ({ entitlements: null }))
  const pageBuilderEnabled = FLAGS.pageBuilder || resolveFeature(entitlements, FEATURES.PAGE_BUILDER)
  // HU-529 · sin la función en el plan: aviso con el plan que la incluye (no 404).
  if (!pageBuilderEnabled) return <FeatureLocked feature={FEATURES.PAGE_BUILDER} />

  const constructorFeatures = {
    layoutAdvanced: resolveFeature(entitlements, FEATURES.LAYOUT_ADVANCED),
    pageStyle: resolveFeature(entitlements, FEATURES.PAGE_STYLE),
    // HU-359 · capacidades que el plan puede apagar (permitidas salvo `false` explícito).
    savedBlocks: featureAllowed(entitlements, FEATURES.SAVED_BLOCKS),
    globalPartials: featureAllowed(entitlements, FEATURES.GLOBAL_PARTIALS),
    dynamicList: featureAllowed(entitlements, FEATURES.DYNAMIC_LIST),
    navDepth: entitlements ? resolveLimit(entitlements, LIMITS.MAX_NAV_DEPTH) : null,
  }

  const { adminUser, db: supabase } = await requireAdminDb()

  // HU-373 (admin) · estructuras de sitio (blueprint) seleccionables por el
  // comerciante solo con el entitlement `site_blueprints` (planes superiores).
  const siteBlueprints = resolveFeature(entitlements, FEATURES.SITE_BLUEPRINTS)
  let blueprints: Array<{ key: string; label: string; description?: string }> = []
  if (siteBlueprints) {
    const opts = await getOnboardingOptions(adminUser.tenantId).catch(() => null)
    if (opts?.allowBlueprint) {
      blueprints = opts.presets
        .filter((p) => p.blueprint)
        .map((p) => ({ key: p.key, label: p.name || p.key, description: p.description ?? undefined }))
    }
  }
  const [pages, cfgRow] = await Promise.all([
    listPagesForBuilder(supabase),
    getStoreConfigRow(supabase),
  ])
  // HU-371 · subconjunto EDITORIAL de la configuración para "Ajustes de sitio".
  const cfg = (cfgRow ?? null) as Record<string, unknown> | null
  const siteConfig = {
    store_name: (cfg?.store_name as string) ?? '',
    store_description: (cfg?.store_description as string | null) ?? null,
    logo_url: (cfg?.logo_url as string | null) ?? null,
    favicon_url: (cfg?.favicon_url as string | null) ?? null,
    instagram_url: (cfg?.instagram_url as string | null) ?? null, instagram_enabled: (cfg?.instagram_enabled as boolean) ?? false,
    facebook_url: (cfg?.facebook_url as string | null) ?? null, facebook_enabled: (cfg?.facebook_enabled as boolean) ?? false,
    tiktok_url: (cfg?.tiktok_url as string | null) ?? null, tiktok_enabled: (cfg?.tiktok_enabled as boolean) ?? false,
    footer_show_store: (cfg?.footer_show_store as boolean) ?? true,
    footer_show_blog: (cfg?.footer_show_blog as boolean) ?? true,
    footer_show_legal: (cfg?.footer_show_legal as boolean) ?? true,
    nav_show_cart: (cfg?.nav_show_cart as boolean) ?? true,
    nav_show_auth: (cfg?.nav_show_auth as boolean) ?? true,
    nav_show_wishlist: (cfg?.nav_show_wishlist as boolean) ?? true,
    layout_variants: (cfg?.layout_variants as Record<string, string> | null) ?? {},
    // HU-122 · el plan puede apagar «Disposición del sitio» (oculta la sección).
    layout_variants_enabled: featureAllowed(entitlements, FEATURES.LAYOUT_VARIANTS),
  }
  // E23 · HU-341 · sub-portales: el editor de sub-portal solo ve y crea páginas de
  // su ámbito; `?subportal=` acota la lista (atajo desde Contenido → Sub-portales).
  const subportalsOn = resolveFeature(entitlements, FEATURES.SUBPORTALS)
  const [allSubportals, scope] = subportalsOn
    ? await Promise.all([listSubportals(supabase).catch(() => []), subportalScopeFor(supabase, adminUser.tenantId, adminUser).catch(() => null)])
    : [[], null]
  const subportalChoices = allSubportals.filter((x) => !scope || scope.includes(x.key)).map((x) => ({ key: x.key, label: x.label, slug: x.slug }))
  const focusSubportal = sp.subportal && subportalChoices.some((x) => x.key === sp.subportal) ? sp.subportal : null
  const visiblePages = (pages ?? []).filter((p) => {
    const k = (p as { subportal_key?: string | null }).subportal_key ?? null
    if (scope) return !!k && scope.includes(k)
    return focusSubportal ? k === focusSubportal : true
  })
  const pageOptions = visiblePages.map((p) => ({
    key: p.key as string,
    label: p.label as string,
    slug: (p.slug as string) ?? '',
    style: (p as { style?: unknown }).style ?? null,
    page_type: ((p as { page_type?: string }).page_type ?? 'custom'),
    enabled: (p as { enabled?: boolean }).enabled ?? true,
    meta_title: ((p as { meta_title?: string | null }).meta_title ?? null),
    meta_description: ((p as { meta_description?: string | null }).meta_description ?? null),
    show_in_footer: ((p as { show_in_footer?: boolean }).show_in_footer ?? false),
    og_image_url: ((p as { og_image_url?: string | null }).og_image_url),
    access: ((p as { access?: string }).access),
    access_groups: ((p as { access_groups?: number[] | null }).access_groups ?? null),
  }))
  const initialPageKey = (sp.page && pageOptions.some((p) => p.key === sp.page) ? sp.page : null) ?? pageOptions.find((p) => p.key === 'home')?.key ?? pageOptions[0]?.key ?? 'home'
  const initialTemplate = (cfg?.template as string | undefined) ?? 'default'

  return (
    <div className="h-[calc(100vh-4rem)] flex flex-col">
      <div className="px-6 py-4 border-b border-gray-100 flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-display text-xl text-brand-primary"><T>Constructor de páginas</T></h1>
            <span className="rounded-full bg-indigo-100 text-indigo-700 text-[10px] font-semibold px-2 py-0.5"><T>beta</T></span>
          </div>
          <p className="font-brand text-xs text-brand-primary/50 mt-0.5">
            <T>Compón cualquier página con bloques. Base de los Templates que visten la Web.</T>
          </p>
        </div>
        <PreviewButton />
      </div>
      <div className="flex-1 overflow-y-auto px-6 py-6 bg-slate-50">
        <div className="max-w-6xl mx-auto">
          <ConstructorClient pages={pageOptions} initialPageKey={initialPageKey} initialTemplate={initialTemplate} features={constructorFeatures} siteConfig={siteConfig} siteBlueprints={siteBlueprints} blueprints={blueprints} subportals={subportalChoices} defaultSubportal={focusSubportal} scoped={!!scope} />
        </div>
      </div>
    </div>
  )
}
