import type { Metadata } from 'next'
import { Cormorant_Garamond, DM_Sans } from 'next/font/google'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import './globals.css'
import { StackProvider, StackTheme } from '@stackframe/stack'
import { stackServerApp } from '../stack'
import AdminSidebar from '@/components/layout/AdminSidebar'
import { getAdminUser } from '@/lib/auth'
import { getAdminDb } from '@/lib/admin-db'
import { getAdminConfig } from '@merkiai/database'
import { getActiveTenantId } from '@/lib/active-tenant'
import { listWorkspaces } from '@/lib/workspaces'
import { FEATURES as FLAGS } from '@/lib/features'
import { getTenantEntitlements } from '@/lib/entitlements'
import { isTenantBlocked } from '@/lib/tenant-status'
import { resolveFeature, featureAllowed, FEATURES } from '@merkiai/tenancy'
import { AdminFeaturesProvider } from '@/components/AdminFeatures'
import TenantSuspended from '@/components/TenantSuspended'
import { canManageBilling } from '@/lib/billing'
import { I18nProvider } from '@merkiai/ui'
import { createTranslator } from '@merkiai/i18n'
import { getAdminLocale } from '@/lib/ui-locale'

const cormorant = Cormorant_Garamond({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  style: ['normal', 'italic'],
  variable: '--font-ahsing',
  display: 'swap',
})

const dmSans = DM_Sans({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  variable: '--font-geeeki',
  display: 'swap',
})

export const metadata: Metadata = {
  title: { default: 'Panel de Administración', template: '%s | Admin' },
  robots: { index: false, follow: false },
}

/** Convierte hex #RRGGBB a canales RGB separados por espacios para Tailwind */
function hexToRgb(hex: string): string {
  const h = hex.replace('#', '')
  const r = parseInt(h.slice(0, 2), 16)
  const g = parseInt(h.slice(2, 4), 16)
  const b = parseInt(h.slice(4, 6), 16)
  return `${r} ${g} ${b}`
}

/** Oscurece un hex multiplicando sus canales por factor (0–1) */
function darkenHex(hex: string, factor = 0.85): string {
  const h = hex.replace('#', '')
  const r = Math.min(255, Math.round(parseInt(h.slice(0, 2), 16) * factor))
  const g = Math.min(255, Math.round(parseInt(h.slice(2, 4), 16) * factor))
  const b = Math.min(255, Math.round(parseInt(h.slice(4, 6), 16) * factor))
  return `${r} ${g} ${b}`
}

/** Rutas que NO requieren verificación de rol de admin */
const PUBLIC_PATHS = ['/login', '/handler', '/no-autorizado']

function isPublicPath(pathname: string): boolean {
  // pathname vacío = build-time (no hay request headers); tratar como público
  // para que Next.js pueda pre-renderizar /_not-found sin sesión de usuario.
  if (!pathname) return true
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + '/') || pathname.startsWith(p + '?'))
}

export default async function AdminRootLayout({ children }: { children: React.ReactNode }) {
  const headersList = await headers()
  const pathname = headersList.get('x-pathname') ?? ''

  // ── Tenant activo (HU-158) ─────────────────────────────────────────────────
  const activeTenantId = await getActiveTenantId()

  // ── Configuración visual del panel (por tenant activo, vía RLS) ────────────
  // HU-158: se lee con el cliente acotado por RLS (no service-role). `.catch`
  // mantiene el login operable si faltara el secreto (degrada a colores default).
  const adminConfig = await getAdminConfig(getAdminDb(activeTenantId), activeTenantId).catch(() => null)
  const adminCSS = adminConfig
    ? `:root {
  --brand-primary: ${hexToRgb(adminConfig.accent_color)};
  --brand-dark:    ${darkenHex(adminConfig.accent_color, 0.85)};
  --brand-sidebar: ${hexToRgb(adminConfig.sidebar_color)};
}`
    : null

  // ── Verificación de rol ────────────────────────────────────────────────────
  // Solo en rutas protegidas (no handler/* ni /no-autorizado)
  let adminUser = null
  if (!isPublicPath(pathname)) {
    adminUser = await getAdminUser({ allowMfaPending: true })
    if (!adminUser) {
      redirect('/no-autorizado')
    }
    // HU-117 · la política exige 2FA y aún no está activo → página de activación.
    if (adminUser.mfaPending && pathname !== '/seguridad-2fa') {
      redirect('/seguridad-2fa')
    }
    // HU-158: correo con perfil admin en >1 tienda y ninguna activa → elegir.
    if (adminUser.needsWorkspaceSelection && pathname !== '/seleccionar-tienda') {
      redirect('/seleccionar-tienda')
    }
  }

  // Datos del topbar
  const displayName = adminUser?.displayName ?? ''
  const initials = displayName
    .split(' ')
    .slice(0, 2)
    .map((w: string) => w[0]?.toUpperCase() ?? '')
    .join('')

  const isProtectedRoute = !isPublicPath(pathname)

  // Workspaces del operador (HU-158): el switcher aparece solo si tiene >1 tienda.
  const workspaces = adminUser ? await listWorkspaces() : []
  const activeWorkspace = workspaces.find((w) => w.tenantId === activeTenantId)

  // HU-350/HU-359 · Constructor disponible por flag legacy o entitlement del plan
  // (fail-open: sin control-plane → default del catálogo). Gobierna el menú.
  const tenantInfo = adminUser
    ? await getTenantEntitlements().catch(() => ({ entitlements: null, status: null }))
    : { entitlements: null, status: null }
  const layoutEntitlements = tenantInfo.entitlements
  const pageBuilderEnabled = adminUser ? (FLAGS.pageBuilder || resolveFeature(layoutEntitlements, FEATURES.PAGE_BUILDER)) : false
  const collectionsEnabled = adminUser ? (FLAGS.collections || resolveFeature(layoutEntitlements, FEATURES.COLLECTIONS)) : false
  const inventoryEnabled = adminUser ? (FLAGS.inventory || resolveFeature(layoutEntitlements, FEATURES.INVENTORY)) : false
  const priceListsEnabled = adminUser ? resolveFeature(layoutEntitlements, FEATURES.PRICE_LISTS) : false
  const quotesEnabled = adminUser ? resolveFeature(layoutEntitlements, FEATURES.QUOTES) : false
  const multiLocationEnabled = adminUser ? resolveFeature(layoutEntitlements, FEATURES.MULTI_LOCATION) : false
  const receivablesEnabled = adminUser ? resolveFeature(layoutEntitlements, FEATURES.RECEIVABLES) : false
  const posEnabled = adminUser ? resolveFeature(layoutEntitlements, FEATURES.POS) : false
  const subportalsEnabled = adminUser ? resolveFeature(layoutEntitlements, FEATURES.SUBPORTALS) : false
  const messagingEnabled = adminUser ? featureAllowed(layoutEntitlements, FEATURES.MESSAGING) : true
  // HU-359 · biblioteca de medios (permitida salvo que el plan la apague).
  const adminFeatures = { mediaLibrary: featureAllowed(layoutEntitlements, FEATURES.MEDIA_LIBRARY) }

  // HU-194 · gate de suspensión: si el tenant está suspendido/cancelado, el panel
  // se bloquea (espejo del storefront). Fail-open (ver isTenantBlocked).
  const tenantBlocked = Boolean(adminUser) && isProtectedRoute && isTenantBlocked(tenantInfo.status)
  // HU-440 · con la tienda suspendida, el administrador aún puede entrar a pagar.
  const billingAllowed = canManageBilling(adminUser?.role)
  const billingBypass = tenantBlocked && billingAllowed && pathname.startsWith('/facturacion')
  const showPastDue = Boolean(adminUser) && isProtectedRoute && tenantInfo.status === 'past_due' && billingAllowed

  // E28 · HU-466 · idioma del panel del usuario (perfil → cookie → navegador → es-CO).
  const uiLocale = await getAdminLocale().catch(() => 'es-CO')
  const tc = createTranslator(uiLocale, 'admin.common')

  return (
    <html lang={uiLocale} className={`${cormorant.variable} ${dmSans.variable}`}>
      <head>
        {/* Tema del panel: sobreescribe los defaults de globals.css con valores de admin_config */}
        {adminCSS && <style dangerouslySetInnerHTML={{ __html: adminCSS }} />}
      </head>
      <body className="bg-gray-50">
        <StackProvider app={stackServerApp}>
          <StackTheme nonce={headersList.get('x-nonce') ?? undefined}>
            <I18nProvider locale={uiLocale}><AdminFeaturesProvider value={adminFeatures}>
            {billingBypass ? (
              <main className="min-h-screen p-6 md:p-10">{children}</main>
            ) : tenantBlocked ? (
              <TenantSuspended canPay={billingAllowed} />
            ) : isProtectedRoute && adminUser ? (
              <div className="flex min-h-screen">
                <AdminSidebar role={adminUser.role} allowedSections={adminUser.allowedSections} pageBuilder={pageBuilderEnabled} collections={collectionsEnabled} inventory={inventoryEnabled} priceLists={priceListsEnabled} quotes={quotesEnabled} multiLocation={multiLocationEnabled} receivables={receivablesEnabled} pos={posEnabled} subportals={subportalsEnabled} messaging={messagingEnabled} />
                <div className="flex-1 flex flex-col min-w-0">
                  {/* Topbar */}
                  <header className="bg-white border-b border-gray-100 pl-14 pr-6 md:px-6 py-4 flex items-center justify-between shadow-sm sticky top-0 z-10">
                    <div className="flex items-center gap-3">
                      <input
                        type="search"
                        placeholder={tc('search')}
                        className="font-brand text-sm border border-gray-200 rounded-full px-4 py-2 w-64 focus:outline-none focus:border-brand-primary"
                      />
                      {workspaces.length > 1 && (
                        <a
                          href="/seleccionar-tienda"
                          title={tc('switch_store')}
                          className="flex items-center gap-2 font-brand text-sm border border-gray-200 rounded-full px-3 py-2 hover:border-brand-primary transition-colors"
                        >
                          <span className="w-6 h-6 rounded-md bg-brand-cream text-brand-primary text-xs font-semibold flex items-center justify-center">
                            {(activeWorkspace?.name ?? 'T').slice(0, 1).toUpperCase()}
                          </span>
                          <span className="hidden sm:block max-w-[140px] truncate text-brand-primary">
                            {activeWorkspace?.name ?? tc('choose_store')}
                          </span>
                          <span className="text-brand-primary/40">▾</span>
                        </a>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="flex items-center gap-2 font-brand text-sm text-brand-primary">
                        <div className="w-8 h-8 rounded-full bg-brand-cream flex items-center justify-center text-xs font-semibold text-brand-primary">
                          {initials || '👤'}
                        </div>
                        <div className="hidden sm:block text-right">
                          <p className="text-sm font-medium truncate max-w-[140px]">{displayName}</p>
                          <p className="text-xs text-brand-primary/40">{createTranslator(uiLocale, 'admin.roles')(adminUser.role)}</p>
                        </div>
                      </div>
                    </div>
                  </header>
                  {showPastDue && (
                    <div role="status" className="bg-amber-50 border-b border-amber-200 px-6 py-2.5 font-brand text-sm text-amber-800 flex flex-wrap items-center justify-between gap-2">
                      <span>{tc('past_due')}</span>
                      <a href="/facturacion" className="underline font-medium">{tc('go_billing')}</a>
                    </div>
                  )}
                  <main className="flex-1 p-6">{children}</main>
                </div>
              </div>
            ) : (
              /* Rutas públicas: handler/*, no-autorizado */
              <>{children}</>
            )}
            </AdminFeaturesProvider></I18nProvider>
          </StackTheme>
        </StackProvider>
      </body>
    </html>
  )
}
