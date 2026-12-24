/**
 * Iconografía de la caja: la MISMA familia de trazo de `@merkiai/ui` (HU-240) que
 * usan el panel y la consola (mismos trazados, `currentColor`, grosor 1.8), más
 * algunos propios del punto de venta. Copia local para no sumar dependencias.
 */
import type { ReactNode, SVGProps } from 'react'

const P = {
  search: (<><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></>),
  plus: (<path d="M12 5v14M5 12h14" />),
  edit: (<><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" /></>),
  trash: (<><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" /><path d="M10 11v6M14 11v6" /></>),
  check: (<path d="M20 6L9 17l-5-5" />),
  alert: (<><circle cx="12" cy="12" r="9" /><path d="M12 8v4M12 16h.01" /></>),
  clock: (<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>),
  settings: (<><circle cx="12" cy="12" r="3" /><path d="M19.4 13a7.9 7.9 0 000-2l2-1.5-2-3.5-2.3 1a8 8 0 00-1.7-1L15 2H9l-.4 2.5a8 8 0 00-1.7 1l-2.3-1-2 3.5L4.6 11a7.9 7.9 0 000 2l-2 1.5 2 3.5 2.3-1a8 8 0 001.7 1L9 22h6l.4-2.5a8 8 0 001.7-1l2.3 1 2-3.5z" /></>),
  catalog: (<><path d="M21 8l-9-5-9 5 9 5 9-5z" /><path d="M3 8v8l9 5 9-5V8" /><path d="M12 13v8" /></>),
  sales: (<><circle cx="9" cy="21" r="1" /><circle cx="20" cy="21" r="1" /><path d="M1 2h3l2.6 13a2 2 0 002 1.6h9.6a2 2 0 002-1.6L22 6H5.5" /></>),
  order: (<><path d="M21 16V8l-9-5-9 5v8l9 5 9-5z" /><path d="M3.3 7L12 12l8.7-5M12 22V12" /></>),
  customer: (<><path d="M17 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2" /><circle cx="9.5" cy="7" r="4" /><path d="M22 21v-2a4 4 0 00-3-3.9" /></>),
  chart: (<><path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 5-6" /></>),
  refresh: (<><path d="M21 12a9 9 0 11-3-6.7L21 7" /><path d="M21 3v4h-4" /></>),
  truck: (<><path d="M1 4h14v11H1zM15 8h4l3 3v4h-7z" /><circle cx="6" cy="18" r="1.6" /><circle cx="18" cy="18" r="1.6" /></>),
  money: (<><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6 10v4M18 10v4" /></>),
  'chevron-left': (<path d="M15 6l-6 6 6 6" />),
  'chevron-right': (<path d="M9 6l6 6-6 6" />),
  close: (<path d="M6 6l12 12M18 6L6 18" />),
  grid: (<><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>),
  lock: (<><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 018 0v4" /></>),
  minus: (<path d="M5 12h14" />),
  camera: (<><path d="M3 8a2 2 0 012-2h2.5l1.5-2h6l1.5 2H19a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2z" /><circle cx="12" cy="13" r="3.5" /></>),
  wifi: (<><path d="M2 8.5a15 15 0 0120 0M5 12a10.5 10.5 0 0114 0M8.5 15.5a5.5 5.5 0 017 0" /><path d="M12 19h.01" /></>),
  'wifi-off': (<><path d="M2 2l20 20" /><path d="M8.5 15.5a5.5 5.5 0 017 0M5 12a10.5 10.5 0 015.2-2.7M14.8 9.4A10.5 10.5 0 0119 12M2 8.5a15 15 0 014.2-2.8M10 4.1A15 15 0 0122 8.5" /><path d="M12 19h.01" /></>),
  store: (<><path d="M3 9l1.5-5h15L21 9" /><path d="M3 9a3 3 0 006 0 3 3 0 006 0 3 3 0 006 0" /><path d="M5 12v8h14v-8" /><path d="M10 20v-5h4v5" /></>),
  return: (<><path d="M9 14L4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 010 11H11" /></>),
  table: (<><rect x="3" y="6" width="18" height="5" rx="1.5" /><path d="M6 11v8M18 11v8" /></>),
} satisfies Record<string, ReactNode>

export type PosIconName = keyof typeof P

export function Icon({ name, size = 20, ...rest }: { name: PosIconName; size?: number } & Omit<SVGProps<SVGSVGElement>, 'name'>) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...rest}>
      {P[name]}
    </svg>
  )
}
