/**
 * E29 · HU-528 · Inicio de cada grupo del menú: secciones requeridas y accesos
 * (los mismos destinos del menú). PURA.
 */
import type { KpiGroup } from '@merkiai/database'
import type { AdminSection } from './roles'

export interface GroupLink { href: string; label: string; section: AdminSection; feature?: string }
export interface GroupHome { title: string; description: string; sections: AdminSection[]; feature?: string; links: GroupLink[] }

export const GROUP_HOME: Record<KpiGroup, GroupHome> = {
  ventas: {
    title: 'Ventas', description: 'Cómo van tus ventas y qué falta por despachar.', sections: ['pedidos'],
    links: [
      { href: '/pedidos', label: 'Pedidos', section: 'pedidos' },
      { href: '/pos', label: 'Punto de venta', section: 'pedidos', feature: 'pos' },
      { href: '/cotizaciones', label: 'Cotizaciones', section: 'productos', feature: 'quotes' },
      { href: '/cartera', label: 'Cartera', section: 'productos', feature: 'receivables' },
      { href: '/reportes', label: 'Reportes', section: 'pedidos' },
    ],
  },
  clientes: {
    title: 'Clientes', description: 'Quién te compra y cómo agruparlos.', sections: ['clientes'],
    links: [
      { href: '/clientes', label: 'Clientes', section: 'clientes' },
      { href: '/segmentos', label: 'Segmentos', section: 'clientes' },
      { href: '/fidelizacion', label: 'Fidelización', section: 'clientes', feature: 'fidelizacion' },
      { href: '/membresias', label: 'Membresías', section: 'clientes', feature: 'membresias' },
    ],
  },
  marketing: {
    title: 'Marketing', description: 'Atrae y vuelve a traer clientes.', sections: ['cupones', 'newsletter', 'ventas_vip', 'pedidos'],
    links: [
      { href: '/marketing', label: 'Campañas y atribución', section: 'pedidos', feature: 'marketing' },
      { href: '/ventas-vip', label: 'Ventas VIP', section: 'ventas_vip' },
      { href: '/cupones', label: 'Cupones', section: 'cupones' },
      { href: '/promociones', label: 'Promociones', section: 'cupones' },
      { href: '/newsletter', label: 'Newsletter', section: 'newsletter' },
    ],
  },
  inventario: {
    title: 'Inventario', description: 'Existencias, compras y producción.', sections: ['productos'], feature: 'inventory',
    links: [
      { href: '/operaciones', label: 'Tablero', section: 'productos', feature: 'inventory' },
      { href: '/inventario', label: 'Existencias', section: 'productos', feature: 'inventory' },
      { href: '/compras', label: 'Compras', section: 'productos', feature: 'inventory' },
      { href: '/produccion', label: 'Producción', section: 'productos', feature: 'inventory' },
    ],
  },
}

/** Accesos visibles según secciones del usuario y funciones del plan. */
export function visibleLinks(home: GroupHome, can: (s: AdminSection) => boolean, hasFeature: (k: string) => boolean): GroupLink[] {
  return home.links.filter((l) => can(l.section) && (!l.feature || hasFeature(l.feature)))
}
