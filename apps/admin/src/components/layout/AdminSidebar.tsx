'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useState, useEffect, useMemo, type ReactNode } from 'react'
import { useStackApp } from '@stackframe/stack'
import { Icon } from '@merkiai/ui'
import type { AdminRole, AdminSection } from '@/lib/roles'
import { ROLE_CONFIG } from '@/lib/roles'
import { FEATURES } from '@/lib/features'
import { useT } from '@merkiai/ui'
import PanelLocaleSelect from './PanelLocaleSelect'
import CommandPalette from './CommandPalette'
import type { CommandEntry } from '@/lib/command-search'
import { T } from '@merkiai/ui'
import { useTx } from '@merkiai/ui'

// ── Tipos ────────────────────────────────────────────────────────────────────

/** Ítem hoja: un link directo */
interface NavLeaf {
  kind: 'leaf'
  href: string
  icon: ReactNode
  label: string
  section: AdminSection
}

/** Sub-ítem dentro de un ítem expandible */
interface NavSubLeaf {
  href: string
  label: string
  icon?: ReactNode
  fullAccessOnly?: boolean
}

/**
 * Ítem que enlaza a una ruta y despliega sub-rutas al estar activo.
 * Puede usarse tanto como hijo de un NavGroup como a nivel raíz.
 */
interface NavLeafWithSubs {
  kind: 'leaf-group'
  href: string
  icon: ReactNode
  label: string
  section: AdminSection
  children: NavSubLeaf[]
}

/** Grupo contenedor (no navega, solo agrupa) */
interface NavGroup {
  kind: 'group'
  icon: ReactNode
  label: string
  /** Sections que pertenecen al grupo — se muestra si el usuario tiene acceso a ALGUNA */
  sections: AdminSection[]
  children: (NavLeaf | NavLeafWithSubs)[]
}

/** Un nodo a nivel raíz puede ser hoja, grupo, o hoja expandible */
type NavNode = NavLeaf | NavGroup | NavLeafWithSubs

// ── Estructura de navegación ─────────────────────────────────────────────────

const NAV: NavNode[] = [
  // Menú organizado por intención del comerciante: vender, atender clientes, hacer
  // marketing, gestionar catálogo e inventario, publicar contenido y configurar.
  { kind: 'leaf', href: '/dashboard', icon: <Icon name="dashboard" />, label: 'Dashboard', section: 'dashboard' },
  { kind: 'leaf', href: '/onboarding', icon: <Icon name="rocket" />, label: 'Configura tu tienda', section: 'configuracion' },
  {
    kind: 'group',
    icon: <Icon name="sales" />,
    label: 'Ventas',
    sections: ['pedidos', 'productos'],
    children: [
      { kind: 'leaf', href: '/inicio/ventas', icon: <Icon name="summary" />, label: 'Resumen', section: 'pedidos' },
      { kind: 'leaf', href: '/pedidos',  icon: <Icon name="order" />,    label: 'Pedidos',  section: 'pedidos' },
      { kind: 'leaf', href: '/cotizaciones', icon: <Icon name="clipboard" />, label: 'Cotizaciones', section: 'productos' },
      { kind: 'leaf', href: '/cartera',      icon: <Icon name="wallet" />,    label: 'Cartera',      section: 'productos' },
      { kind: 'leaf', href: '/reportes', icon: <Icon name="chart" />,    label: 'Reportes', section: 'pedidos' },
      { kind: 'leaf', href: '/reportes/patrones', icon: <Icon name="trend" />, label: 'Patrones de compra', section: 'pedidos' },
    ],
  },
  // E25 · la caja es un canal propio: va en el primer nivel (gateada por la feature `pos`).
  { kind: 'leaf', href: '/pos', icon: <Icon name="register" />, label: 'Punto de venta', section: 'pedidos' },
  {
    kind: 'group',
    icon: <Icon name="customer" />,
    label: 'Clientes',
    sections: ['clientes', 'ventas_vip'],
    children: [
      { kind: 'leaf', href: '/inicio/clientes', icon: <Icon name="summary" />, label: 'Resumen', section: 'clientes' },
      { kind: 'leaf', href: '/clientes', icon: <Icon name="users" />, label: 'Clientes', section: 'clientes' },
      // Una sola pantalla para segmentos manuales, por reglas y por afinidad.
      { kind: 'leaf', href: '/segmentos', icon: <Icon name="target" />, label: 'Segmentos', section: 'clientes' },
      { kind: 'leaf', href: '/fidelizacion', icon: <Icon name="heart" />,  label: 'Fidelización', section: 'clientes' },
      { kind: 'leaf', href: '/membresias',  icon: <Icon name="refresh" />, label: 'Membresías', section: 'clientes' },
      { kind: 'leaf', href: '/tramites',    icon: <Icon name="inbox" />,  label: 'Trámites',    section: 'clientes' },
      { kind: 'leaf', href: '/formularios', icon: <Icon name="form" />,   label: 'Formularios', section: 'clientes' },
    ],
  },
  {
    kind: 'group',
    icon: <Icon name="sparkles" />,
    label: 'Marketing',
    sections: ['pedidos', 'cupones', 'ventas_vip', 'newsletter'],
    children: [
      { kind: 'leaf', href: '/inicio/marketing', icon: <Icon name="summary" />, label: 'Resumen', section: 'cupones' },
      { kind: 'leaf', href: '/marketing', icon: <Icon name="megaphone" />,   label: 'Campañas y atribución', section: 'pedidos' },
      { kind: 'leaf', href: '/ventas-vip',  icon: <Icon name="crown" />,   label: 'Ventas VIP',  section: 'ventas_vip' },
      { kind: 'leaf', href: '/cupones',     icon: <Icon name="coupon" />, label: 'Cupones',     section: 'cupones' },
      { kind: 'leaf', href: '/promociones', icon: <Icon name="percent" />,  label: 'Promociones', section: 'cupones' },
      { kind: 'leaf', href: '/gift-cards',  icon: <Icon name="gift" />,   label: 'Gift cards',  section: 'cupones' },
      { kind: 'leaf', href: '/newsletter', icon: <Icon name="send" />, label: 'Newsletter', section: 'newsletter' },
    ],
  },
  {
    kind: 'group',
    icon: <Icon name="catalog" />,
    label: 'Catálogo',
    sections: ['productos', 'categorias', 'variantes'],
    children: [
      { kind: 'leaf', href: '/productos',  icon: <Icon name="product" />,  label: 'Productos',   section: 'productos' },
      { kind: 'leaf', href: '/categorias', icon: <Icon name="category" />, label: 'Categorías',  section: 'categorias' },
      { kind: 'leaf', href: '/variantes',  icon: <Icon name="variant" />,  label: 'Variantes',   section: 'variantes' },
      { kind: 'leaf', href: '/modificadores', icon: <Icon name="sliders" />,  label: 'Modificadores', section: 'productos' },
      { kind: 'leaf', href: '/bundles',    icon: <Icon name="layers" />,   label: 'Bundles',     section: 'productos' },
      { kind: 'leaf', href: '/listas-precio', icon: <Icon name="tag" />, label: 'Listas de precio', section: 'productos' },
      { kind: 'leaf', href: '/resenas',    icon: <Icon name="star" />,     label: 'Reseñas',     section: 'productos' },
    ],
  },
  {
    // E24 · se filtra en runtime según `inventory` (flag/entitlement).
    kind: 'group',
    icon: <Icon name="box" />,
    label: 'Inventario',
    sections: ['productos'],
    children: [
      { kind: 'leaf', href: '/inicio/inventario', icon: <Icon name="summary" />, label: 'Resumen', section: 'productos' },
      { kind: 'leaf', href: '/operaciones', icon: <Icon name="activity" />,   label: 'Tablero',    section: 'productos' },
      { kind: 'leaf', href: '/inventario', icon: <Icon name="grid" />,  label: 'Existencias', section: 'productos' },
      { kind: 'leaf', href: '/compras',    icon: <Icon name="basket" />,    label: 'Compras',    section: 'productos' },
      { kind: 'leaf', href: '/produccion', icon: <Icon name="factory" />,  label: 'Producción', section: 'productos' },
    ],
  },
  {
    kind: 'group',
    icon: <Icon name="content" />,
    label: 'Sitio web',
    sections: ['contenido', 'blog', 'apariencia', 'media'],
    children: [
      { kind: 'leaf', href: '/contenido',  icon: <Icon name="file" />, label: 'Páginas',    section: 'contenido' },
      // HU-350/HU-359 · "Constructor" se filtra en runtime según `pageBuilder`.
      { kind: 'leaf', href: '/constructor', icon: <Icon name="builder" />, label: 'Constructor', section: 'contenido' },
      { kind: 'leaf', href: '/plantillas',          icon: <Icon name="template" />,    label: 'Plantillas', section: 'apariencia' },
      { kind: 'leaf', href: '/configuracion/temas', icon: <Icon name="palette" />, label: 'Temas',    section: 'apariencia' },
      { kind: 'leaf', href: '/colecciones', icon: <Icon name="list" />, label: 'Colecciones', section: 'contenido' },
      { kind: 'leaf', href: '/blog',       icon: <Icon name="blog" />,       label: 'Blog',       section: 'blog' },
      { kind: 'leaf', href: '/media',               icon: <Icon name="media" />,   label: 'Archivos', section: 'media' },
      { kind: 'leaf', href: '/traducciones', icon: <Icon name="translate" />, label: 'Traducciones', section: 'contenido' },
      // E23 · HU-341/343 · sub-portales (gated) e intranet.
      { kind: 'leaf', href: '/subportales', icon: <Icon name="sitemap" />, label: 'Sub-portales', section: 'contenido' },
      { kind: 'leaf', href: '/intranet', icon: <Icon name="lock" />, label: 'Intranet', section: 'contenido' },
    ],
  },
  // Configuración como nodo raíz expandible: tienda → cobros y envíos → comunicaciones → integraciones → cuenta.
  {
    kind: 'leaf-group',
    href: '/configuracion',
    icon: <Icon name="settings" />,
    label: 'Configuración',
    section: 'configuracion',
    children: [
      { href: '/configuracion/general', label: 'General', icon: <Icon name="store" /> },
      { href: '/configuracion/dominio', label: 'Dominio', icon: <Icon name="domain" /> },
      { href: '/configuracion/idiomas', label: 'Idiomas y mercados', icon: <Icon name="flag" />, fullAccessOnly: true },
      { href: '/configuracion/pagos',   label: 'Pagos',   icon: <Icon name="card" />, fullAccessOnly: true },
      { href: '/configuracion/envios',  label: 'Envíos',  icon: <Icon name="truck" />, fullAccessOnly: true },
      { href: '/configuracion/impuestos', label: 'Impuestos', icon: <Icon name="scale" />, fullAccessOnly: true },
      { href: '/configuracion/facturacion', label: 'Factura electrónica (DIAN)', icon: <Icon name="invoice" />, fullAccessOnly: true },
      { href: '/configuracion/emails',  label: 'Correo de la tienda',  icon: <Icon name="at" />, fullAccessOnly: true },
      { href: '/configuracion/plantillas-correo', label: 'Plantillas de correo', icon: <Icon name="newsletter" /> },
      { href: '/configuracion/mensajeria', label: 'WhatsApp y SMS', icon: <Icon name="message" />, fullAccessOnly: true },
      { href: '/configuracion/marketing', label: 'Píxeles y email-marketing', icon: <Icon name="eye" />, fullAccessOnly: true },
      { href: '/configuracion/integraciones', label: 'Integraciones y API', icon: <Icon name="key" />, fullAccessOnly: true },
      { href: '/redirects',             label: 'Redirecciones', icon: <Icon name="link" /> },
      { href: '/configuracion/legal',   label: 'Legal', icon: <Icon name="shield" /> },
      { href: '/facturacion',           label: 'Mi plan Merkiai', icon: <Icon name="plan" />, fullAccessOnly: true },
    ],
  },
  {
    kind: 'group',
    icon: <Icon name="system" />,
    label: 'Sistema',
    sections: ['usuarios', 'sistema'],
    children: [
      { kind: 'leaf', href: '/usuarios',          icon: <Icon name="badge" />,    label: 'Usuarios del panel',   section: 'usuarios' },
      { kind: 'leaf', href: '/ubicaciones',       icon: <Icon name="map-pin" />,   label: 'Sedes', section: 'sistema' },
      { kind: 'leaf', href: '/emails',            icon: <Icon name="mail" />,     label: 'Correos enviados',    section: 'sistema' },
      { kind: 'leaf', href: '/auditoria',         icon: <Icon name="audit" />,    label: 'Auditoría',  section: 'sistema' },
      { kind: 'leaf', href: '/rendimiento',       icon: <Icon name="gauge" />,   label: 'Rendimiento', section: 'sistema' },
      { kind: 'leaf', href: '/sistema/apariencia', icon: <Icon name="monitor" />, label: 'Apariencia del panel', section: 'sistema' },
    ],
  },
]

// ── Helpers ──────────────────────────────────────────────────────────────────

/** HU-350/HU-359 · aplica el gating runtime del Constructor sobre el NAV estático
 *  (filtra el leaf `/constructor` cuando el plan/flag no lo habilita). */
// ── E28 · HU-466 · etiquetas del menú por idioma (clave derivada del href) ─────
const GROUP_KEYS: Record<string, string> = {
  'Ventas': 'group_sales', 'Clientes': 'group_customers', 'Marketing': 'group_marketing', 'Catálogo': 'group_catalog',
  'Inventario': 'group_inventory', 'Sitio web': 'group_site', 'Sistema': 'group_system',
}
function navKey(node: { label: string; href?: string }): string {
  if (node.href) return node.href.replace(/^\//, '').replace(/[/-]/g, '_') || 'dashboard'
  return GROUP_KEYS[node.label] ?? node.label
}

function navFor(pageBuilder: boolean, collections: boolean, inventory: boolean, priceLists: boolean, quotes: boolean, multiLocation: boolean, receivables = false, pos = false, subportals = false, messaging = true): NavNode[] {
  const hidden = new Set<string>()
  // HU-368 · con el Constructor disponible, "Páginas" (/contenido) se retira; sin
  // él, se conserva "Páginas" como editor de respaldo (cero regresión por plan).
  // HU-370 · ídem "Configuración → Legal" (se edita como páginas en el Constructor).
  if (pageBuilder) { hidden.add('/contenido'); hidden.add('/configuracion/legal') }
  else hidden.add('/constructor')
  if (!collections) hidden.add('/colecciones')
  // E24 · sin el módulo de inventario, se oculta "Operaciones" (sus leaves).
  if (!inventory) { hidden.add('/operaciones'); hidden.add('/inventario'); hidden.add('/compras'); hidden.add('/produccion'); hidden.add('/modificadores'); hidden.add('/inicio/inventario') }
  // E24 · HU-407 · "Listas de precio" se gatea por su propia feature `price_lists`.
  if (!priceLists) hidden.add('/listas-precio')
  // E24 · HU-408 · "Cotizaciones" se gatea por su propia feature `quotes`.
  if (!quotes) hidden.add('/cotizaciones')
  // E18 · HU-176 · "Ubicaciones" se gatea por `multi_location`.
  if (!multiLocation) hidden.add('/ubicaciones')
  // E27 · "Cartera" se gatea por `receivables` (funciona aun sin el módulo de inventario).
  if (!receivables) hidden.add('/cartera')
  // E25 · «Punto de venta» se gatea por la feature `pos`.
  if (!pos) hidden.add('/pos')
  if (!subportals) hidden.add('/subportales')
  if (!messaging) hidden.add('/configuracion/mensajeria')
  if (hidden.size === 0) return NAV
  return NAV.map((node) => {
    if (node.kind === 'group') {
      return { ...node, children: node.children.filter((c) => !('href' in c && hidden.has(c.href as string))) }
    }
    if (node.kind === 'leaf-group') {
      return { ...node, children: node.children.filter((c) => !hidden.has(c.href)) }
    }
    return node
  // Oculta grupos que quedaron sin hijos (p. ej. "Operaciones" sin el módulo) y
  // los accesos de primer nivel gateados (p. ej. «Punto de venta» sin `pos`).
  }).filter((node) => (node.kind !== 'group' || node.children.length > 0) && (node.kind !== 'leaf' || !hidden.has(node.href)))
}

/**
 * ¿El pathname pertenece a un leaf-group? Se acota a sus **hijos declarados** (no a
 * un prefijo amplio): así `/configuracion/temas` (que es de Apariencia) no marca
 * activo a "Configuración" solo por compartir el prefijo `/configuracion`.
 */
function leafGroupActive(node: NavLeafWithSubs, pathname: string): boolean {
  if (pathname === node.href) return true
  return node.children.some((sub) => pathname === sub.href || pathname.startsWith(sub.href + '/'))
}

/** Devuelve el label del grupo/leaf-group activo si el pathname pertenece a él */
function getActiveGroupId(nodes: NavNode[], pathname: string): string | null {
  for (const node of nodes) {
    if (node.kind === 'group') {
      const hasActive = node.children.some(
        (child) => pathname === child.href || pathname.startsWith(child.href + '/')
      )
      if (hasActive) return node.label
    } else if (node.kind === 'leaf-group') {
      if (leafGroupActive(node, pathname)) return node.label
    }
  }
  return null
}

// ── Componente principal ─────────────────────────────────────────────────────

interface Props { role: AdminRole; allowedSections?: AdminSection[]; pageBuilder?: boolean; collections?: boolean; inventory?: boolean; priceLists?: boolean; quotes?: boolean; multiLocation?: boolean; receivables?: boolean; pos?: boolean; subportals?: boolean; messaging?: boolean }

export default function AdminSidebar({ role, allowedSections: allowedSectionsProp, pageBuilder, collections, inventory, priceLists, quotes, multiLocation, receivables, pos, subportals, messaging }: Props) {
  const tx = useTx()
  const pathname = usePathname()
  const app = useStackApp()

  // HU-281: usa las secciones efectivas (rol + matriz del plan); fallback al rol.
  const allowedSections = allowedSectionsProp ?? ROLE_CONFIG[role].sections
  const fullAccess = role === 'super_admin' || role === 'admin'

  // HU-350/HU-359 · NAV con el Constructor gated. Prop ausente → flag legacy.
  const pbEnabled = pageBuilder ?? FEATURES.pageBuilder
  const collEnabled = collections ?? FEATURES.collections
  const invEnabled = inventory ?? FEATURES.inventory
  const plEnabled = priceLists ?? false
  const quEnabled = quotes ?? false
  const mlEnabled = multiLocation ?? false
  const rcEnabled = receivables ?? false
  const posEnabled = pos ?? false
  const spEnabled = subportals ?? false
  const msgEnabled = messaging ?? true
  const nav = useMemo(() => navFor(pbEnabled, collEnabled, invEnabled, plEnabled, quEnabled, mlEnabled, rcEnabled, posEnabled, spEnabled, msgEnabled), [pbEnabled, collEnabled, invEnabled, plEnabled, quEnabled, mlEnabled, rcEnabled, posEnabled, spEnabled, msgEnabled])

  // Drawer móvil
  const [drawerOpen, setDrawerOpen] = useState(false)

  // Grupos abiertos: se inicializan con el grupo activo actual
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => {
    const active = getActiveGroupId(nav, pathname)
    return active ? new Set([active]) : new Set()
  })

  // Si el pathname cambia (navegación), abrir el grupo correspondiente y cerrar drawer
  useEffect(() => {
    const active = getActiveGroupId(nav, pathname)
    if (active) setOpenGroups((prev) => new Set([...prev, active]))
    setDrawerOpen(false)
  }, [pathname, nav])

  function toggleGroup(label: string) {
    setOpenGroups((prev) => {
      const next = new Set(prev)
      next.has(label) ? next.delete(label) : next.add(label)
      return next
    })
  }

  async function handleSignOut() { await app.signOut() }
  // E28 · HU-466 · etiquetas e idioma del panel.
  const ta = useT('admin')
  const tc = useT('admin.common')
  const tn = useT('admin.nav')
  const L = (node: { label: string; href?: string }) => { const k = navKey(node); return tn.has(k) ? tn(k) : node.label }

  // Filtra los nodos visibles según el rol
  const visibleNodes = nav.filter((node) => {
    if (node.kind === 'leaf') return allowedSections.includes(node.section)
    if (node.kind === 'leaf-group') return allowedSections.includes(node.section)
    // Grupo: visible si el usuario tiene acceso a al menos un hijo
    return node.sections.some((s) => allowedSections.includes(s))
  })

  // HU-530 · entradas del buscador Ctrl+K: lo mismo que el menú muestra + acciones rápidas.
  const commandEntries = useMemo<CommandEntry[]>(() => {
    const out: CommandEntry[] = []
    const add = (href: string, label: string, group: string) => { if (!out.some((e) => e.href === href)) out.push({ id: href, href, label, group, kind: 'nav' }) }
    for (const node of visibleNodes) {
      if (node.kind === 'leaf') add(node.href, L(node), '')
      else if (node.kind === 'leaf-group') {
        add(node.href, L(node), '')
        for (const sub of node.children) if (!sub.fullAccessOnly || fullAccess) add(sub.href, L(sub), L(node))
      } else {
        for (const child of node.children) {
          if (!allowedSections.includes(child.section)) continue
          add(child.href, L(child), L(node))
          if (child.kind === 'leaf-group') for (const sub of child.children) if (!sub.fullAccessOnly || fullAccess) add(sub.href, L(sub), L(child))
        }
      }
    }
    const action = (href: string, label: string, section: AdminSection) => { if (allowedSections.includes(section)) out.push({ id: `a:${href}`, href, label, group: tx('Acción'), kind: 'action' }) }
    action('/productos/nuevo', tx('Nuevo producto'), 'productos')
    action('/blog/nuevo', tx('Nueva entrada del blog'), 'blog')
    action('/pedidos', tx('Ver pedidos'), 'pedidos')
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nav, allowedSections, fullAccess, tn, tx])

  return (
    <>
      {/* Hamburger — solo móvil */}
      <button
        aria-label={tx("Abrir menú")}
        onClick={() => setDrawerOpen(true)}
        className="md:hidden fixed top-0 left-0 z-50 h-14 w-14 flex items-center justify-center text-brand-sidebar"
      >
        <svg className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
        </svg>
      </button>

      {/* Overlay backdrop — solo móvil */}
      {drawerOpen && (
        <div
          className="md:hidden fixed inset-0 z-40 bg-black/50"
          onClick={() => setDrawerOpen(false)}
        />
      )}

    <aside className={[
      'w-56 flex-shrink-0 bg-brand-sidebar flex flex-col',
      // Móvil: drawer fijo fuera de pantalla; desktop: elemento de flujo normal
      'fixed inset-y-0 left-0 z-50 transition-transform duration-300',
      'md:relative md:z-auto md:translate-x-0 md:min-h-screen',
      drawerOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0',
    ].join(' ')}>
      {/* Logo */}
      <div className="p-5 border-b border-brand-cream/10">
        <Link href="/dashboard" className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-full bg-brand-cream flex items-center justify-center">
            <span className="font-display text-brand-primary text-xs font-bold">▲</span>
          </div>
          <span className="font-display text-brand-cream text-base"><T>Admin</T></span>
        </Link>
      </div>

      {/* HU-530 · buscador de comandos (Ctrl/Cmd+K) */}
      <div className="px-3 pt-3"><CommandPalette entries={commandEntries} /></div>

      {/* Nav */}
      <nav className="flex-1 p-3 space-y-0.5 overflow-y-auto">
        {visibleNodes.map((node) => {

          // ── Hoja simple ─────────────────────────────────────────────────────
          if (node.kind === 'leaf') {
            const isActive = pathname === node.href || pathname.startsWith(node.href + '/')
            return (
              <Link
                key={node.href}
                href={node.href}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-xl font-brand text-sm transition-colors ${
                  isActive
                    ? 'bg-brand-dark text-brand-cream font-semibold'
                    : 'text-brand-cream/60 hover:text-brand-cream hover:bg-brand-cream/10'
                }`}
              >
                <span className="text-base leading-none">{node.icon}</span>
                {L(node)}
              </Link>
            )
          }

          // ── Hoja expandible a nivel raíz (ej. Configuración) ───────────────
          if (node.kind === 'leaf-group') {
            const isActive = leafGroupActive(node, pathname)
            // La expansión la controla el estado (no la ruta): así se puede
            // colapsar aunque estés dentro de una subpágina. La navegación la
            // hace el Link; el chevron es un botón de toggle independiente.
            const isOpen = openGroups.has(node.label)
            return (
              <div key={node.href}>
                <div
                  className={`flex items-center rounded-xl font-brand text-sm transition-colors ${
                    isActive
                      ? 'bg-brand-dark text-brand-cream font-semibold'
                      : 'text-brand-cream/60 hover:text-brand-cream hover:bg-brand-cream/10'
                  }`}
                >
                  <Link href={node.href} className="flex items-center gap-3 px-3 py-2.5 flex-1 min-w-0">
                    <span className="text-base leading-none">{node.icon}</span>
                    <span className="flex-1">{L(node)}</span>
                  </Link>
                  <button
                    type="button"
                    aria-label={isOpen ? `Colapsar ${L(node)}` : `Expandir ${L(node)}`}
                    aria-expanded={isOpen}
                    onClick={() => toggleGroup(node.label)}
                    className="shrink-0 px-3 py-2.5 text-current/70 hover:text-current"
                  >
                    <svg
                      className={`w-3 h-3 transition-transform duration-200 ${isOpen ? 'rotate-90' : ''}`}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2.5}
                      viewBox="0 0 24 24"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                    </svg>
                  </button>
                </div>

                {isOpen && (
                  <div className="mt-0.5 ml-3 pl-3 border-l border-brand-cream/15 space-y-0.5">
                    {node.children
                      .filter((sub) => !sub.fullAccessOnly || fullAccess)
                      .map((sub) => {
                        const subActive = pathname === sub.href
                        return (
                          <Link
                            key={sub.href}
                            href={sub.href}
                            className={`flex items-center gap-2.5 px-2 py-1.5 rounded-md font-brand text-xs transition-colors ${
                              subActive
                                ? 'text-brand-cream font-semibold'
                                : 'text-brand-cream/40 hover:text-brand-cream'
                            }`}
                          >
                            {sub.icon && <span className="text-sm leading-none">{sub.icon}</span>}
                            {L(sub)}
                          </Link>
                        )
                      })}
                  </div>
                )}
              </div>
            )
          }

          // ── Grupo contenedor ────────────────────────────────────────────────
          const isOpen = openGroups.has(node.label)
          const visibleChildren = node.children.filter((child) =>
            allowedSections.includes(child.section)
          )
          if (!visibleChildren.length) return null

          const groupHasActive = visibleChildren.some(
            (child) => pathname === child.href || pathname.startsWith(child.href + '/')
          )

          return (
            <div key={L(node)}>
              {/* Cabecera del grupo */}
              <button
                onClick={() => toggleGroup(node.label)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl font-brand text-sm transition-colors ${
                  groupHasActive && !isOpen
                    ? 'text-brand-cream'
                    : 'text-brand-cream/50 hover:text-brand-cream hover:bg-brand-cream/10'
                }`}
              >
                <span className="text-base leading-none">{node.icon}</span>
                <span className="flex-1 text-left">{L(node)}</span>
                <svg
                  className={`w-3 h-3 transition-transform duration-200 ${isOpen ? 'rotate-90' : ''}`}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2.5}
                  viewBox="0 0 24 24"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                </svg>
              </button>

              {/* Hijos del grupo */}
              {isOpen && (
                <div className="mt-0.5 ml-3 pl-3 border-l border-brand-cream/15 space-y-0.5">
                  {visibleChildren.map((child) => {
                    // leaf-group hijo (extensibilidad futura)
                    if (child.kind === 'leaf-group') {
                      const isLeafActive = leafGroupActive(child, pathname)
                      return (
                        <div key={child.href}>
                          <Link
                            href={child.href}
                            className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg font-brand text-xs transition-colors ${
                              isLeafActive
                                ? 'bg-brand-cream/15 text-brand-cream font-semibold'
                                : 'text-brand-cream/50 hover:text-brand-cream hover:bg-brand-cream/10'
                            }`}
                          >
                            <span className="text-sm leading-none">{child.icon}</span>
                            {L(child)}
                            <svg
                              className={`ml-auto w-2.5 h-2.5 transition-transform ${isLeafActive ? 'rotate-90' : ''}`}
                              fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24"
                            >
                              <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                            </svg>
                          </Link>
                          {isLeafActive && (
                            <div className="mt-0.5 ml-3 pl-2.5 border-l border-brand-cream/10 space-y-0.5">
                              {child.children
                                .filter((sub) => !sub.fullAccessOnly || fullAccess)
                                .map((sub) => {
                                  const subActive = pathname === sub.href
                                  return (
                                    <Link
                                      key={sub.href}
                                      href={sub.href}
                                      className={`flex items-center gap-2.5 px-2 py-1.5 rounded-md font-brand text-xs transition-colors ${
                                        subActive
                                          ? 'text-brand-cream font-semibold'
                                          : 'text-brand-cream/40 hover:text-brand-cream'
                                      }`}
                                    >
                                      {sub.icon && <span className="text-sm leading-none">{sub.icon}</span>}
                                      {L(sub)}
                                    </Link>
                                  )
                                })}
                            </div>
                          )}
                        </div>
                      )
                    }

                    // leaf hijo normal
                    const isActive = pathname === child.href || pathname.startsWith(child.href + '/')
                    return (
                      <Link
                        key={child.href}
                        href={child.href}
                        className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg font-brand text-xs transition-colors ${
                          isActive
                            ? 'bg-brand-cream/15 text-brand-cream font-semibold'
                            : 'text-brand-cream/50 hover:text-brand-cream hover:bg-brand-cream/10'
                        }`}
                      >
                        <span className="text-sm leading-none">{child.icon}</span>
                        {L(child)}
                      </Link>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
      </nav>

      {/* Footer */}
      <div className="p-4 border-t border-brand-cream/10 space-y-3">
        <div className="px-3"><PanelLocaleSelect /></div>
        <div className="px-3">
          <span className={`text-xs font-brand font-semibold px-2.5 py-1 rounded-full ${
            role === 'super_admin' ? 'bg-red-500/20 text-red-300' :
            role === 'admin'       ? 'bg-brand-cream/20 text-brand-cream/70' :
            role === 'vendedor'    ? 'bg-green-500/20 text-green-300' :
                                     'bg-blue-500/20 text-blue-300'
          }`}>
            {ta(`roles.${role}`)}
          </span>
        </div>
        <button
          onClick={handleSignOut}
          className="w-full flex items-center gap-3 px-3 py-2 rounded-xl font-brand text-sm text-brand-cream/40 hover:text-brand-cream hover:bg-brand-cream/10 transition-colors"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15M12 9l-3 3m0 0l3 3m-3-3h12.75" />
          </svg>
          {tc('sign_out')}
        </button>
      </div>
    </aside>
    </>
  )
}
