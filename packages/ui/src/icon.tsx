import type { ReactNode, SVGProps } from 'react'

/**
 * Iconografía única del panel (HU-240). Familia de trazo (stroke), `currentColor`,
 * un solo grosor. Reemplaza los emojis del admin y los SVG ad-hoc. Uso:
 *   <Icon name="product" size={18} />
 * El color se hereda del contexto (CSS `color`/`stroke`).
 */
export type IconName =
  // genéricos / acciones
  | 'dashboard' | 'summary' | 'rocket' | 'search' | 'filter' | 'plus' | 'edit' | 'trash'
  | 'more' | 'bell' | 'external' | 'check' | 'alert' | 'clock' | 'settings'
  | 'chart' | 'calendar' | 'refresh' | 'truck' | 'ban' | 'money'
  | 'chevron-left' | 'chevron-right' | 'close' | 'grid' | 'list' | 'lock' | 'star' | 'sparkles'
  // admin · objetos
  | 'catalog' | 'product' | 'category' | 'variant' | 'sales' | 'order'
  | 'customer' | 'users' | 'coupon' | 'content' | 'builder' | 'blog'
  | 'newsletter' | 'appearance' | 'palette' | 'media' | 'system'
  // console · objetos
  | 'tenant' | 'plan' | 'preset' | 'domain' | 'audit'
  // menú del panel · un icono por sección (sin repetir)
  | 'layers' | 'trend' | 'megaphone' | 'form' | 'inbox' | 'heart' | 'percent' | 'gift' | 'crown'
  | 'activity' | 'box' | 'basket' | 'factory' | 'sliders' | 'tag' | 'clipboard' | 'wallet' | 'register' | 'receipt'
  | 'file' | 'sitemap' | 'translate' | 'send' | 'template' | 'store' | 'flag' | 'card' | 'at' | 'mail'
  | 'message' | 'key' | 'invoice' | 'link' | 'shield' | 'map-pin' | 'gauge' | 'target' | 'monitor' | 'scale'
  | 'eye' | 'badge'

const P: Record<IconName, ReactNode> = {
  dashboard: (<><rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" /></>),
  sparkles: (<><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></>),
  rocket: (<><path d="M5 15c-1.5 1.5-2 5-2 5s3.5-.5 5-2" /><path d="M9 13a9 9 0 019-9c1 0 1 0 1 1a9 9 0 01-9 9" /><path d="M9 13l-2-1 1-3M11 15l1 2 3-1" /><circle cx="14.5" cy="8.5" r="1" /></>),
  search: (<><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></>),
  filter: (<path d="M3 5h18l-7 8v5l-4 2v-7z" />),
  plus: (<path d="M12 5v14M5 12h14" />),
  edit: (<><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" /></>),
  trash: (<><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" /><path d="M10 11v6M14 11v6" /></>),
  more: (<><circle cx="12" cy="5" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="12" cy="19" r="1" /></>),
  bell: (<><path d="M6 8a6 6 0 1112 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10 21a2 2 0 004 0" /></>),
  external: (<><path d="M14 3h7v7" /><path d="M10 14L21 3" /><path d="M21 14v7H3V3h7" /></>),
  check: (<path d="M20 6L9 17l-5-5" />),
  alert: (<><circle cx="12" cy="12" r="9" /><path d="M12 8v4M12 16h.01" /></>),
  clock: (<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>),
  settings: (<><circle cx="12" cy="12" r="3" /><path d="M19.4 13a7.9 7.9 0 000-2l2-1.5-2-3.5-2.3 1a8 8 0 00-1.7-1L15 2H9l-.4 2.5a8 8 0 00-1.7 1l-2.3-1-2 3.5L4.6 11a7.9 7.9 0 000 2l-2 1.5 2 3.5 2.3-1a8 8 0 001.7 1L9 22h6l.4-2.5a8 8 0 001.7-1l2.3 1 2-3.5z" /></>),
  catalog: (<><path d="M21 8l-9-5-9 5 9 5 9-5z" /><path d="M3 8v8l9 5 9-5V8" /><path d="M12 13v8" /></>),
  product: (<><path d="M5 8h14l-1 13H6z" /><path d="M9 8V6a3 3 0 016 0v2" /></>),
  category: (<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z" />),
  variant: (<><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3" /><path d="M1 14h6M9 8h6M17 16h6" /></>),
  sales: (<><circle cx="9" cy="21" r="1" /><circle cx="20" cy="21" r="1" /><path d="M1 2h3l2.6 13a2 2 0 002 1.6h9.6a2 2 0 002-1.6L22 6H5.5" /></>),
  order: (<><path d="M21 16V8l-9-5-9 5v8l9 5 9-5z" /><path d="M3.3 7L12 12l8.7-5M12 22V12" /></>),
  customer: (<><path d="M17 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2" /><circle cx="9.5" cy="7" r="4" /><path d="M22 21v-2a4 4 0 00-3-3.9" /></>),
  users: (<><path d="M17 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2" /><circle cx="9.5" cy="7" r="4" /><path d="M22 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8" /></>),
  coupon: (<><path d="M20 10V7a2 2 0 00-2-2H6a2 2 0 00-2 2v3a2 2 0 010 4v3a2 2 0 002 2h12a2 2 0 002-2v-3a2 2 0 010-4z" /><path d="M14 5v14" /></>),
  content: (<><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" /><path d="M14 2v6h6M8 13h8M8 17h5" /></>),
  builder: (<><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M9 9v12" /></>),
  blog: (<><path d="M4 4h12v16H4z" /><path d="M8 8h4M8 12h4M8 16h2" /><path d="M20 6v12l-2 2-2-2V6z" /></>),
  newsletter: (<><rect x="2" y="4" width="20" height="16" rx="2" /><path d="M22 7l-10 6L2 7" /></>),
  appearance: (<><path d="M9.5 14.5L3 21" /><path d="M14 4l6 6-7.5 7.5a3 3 0 01-4.2 0l-1.8-1.8a3 3 0 010-4.2z" /><path d="M13 9l2 2" /></>),
  palette: (<><circle cx="13.5" cy="6.5" r="1" /><circle cx="17.5" cy="10.5" r="1" /><circle cx="8.5" cy="7.5" r="1" /><circle cx="6.5" cy="12.5" r="1" /><path d="M12 2a10 10 0 100 20c1.4 0 2-1 2-2 0-1.3-1-1.5-1-2.5s.8-1.5 2-1.5h1a4 4 0 004-4c0-5-4-10-10-10z" /></>),
  media: (<><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="M21 15l-5-5L5 21" /></>),
  system: (<><rect x="3" y="4" width="18" height="6" rx="1.5" /><rect x="3" y="14" width="18" height="6" rx="1.5" /><path d="M7 7h.01M7 17h.01" /></>),
  tenant: (<><path d="M3 21h18M5 21V7l8-4v18M19 21V11l-6-4" /><path d="M9 9v.01M9 13v.01M9 17v.01" /></>),
  plan: (<><rect x="3" y="4" width="18" height="6" rx="1.5" /><rect x="3" y="14" width="18" height="6" rx="1.5" /></>),
  preset: (<><rect x="8" y="8" width="13" height="13" rx="2" /><path d="M16 8V5a2 2 0 00-2-2H5a2 2 0 00-2 2v9a2 2 0 002 2h3" /></>),
  domain: (<><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 000 18M12 3a14 14 0 010 18" /></>),
  audit: (<><rect x="4" y="5" width="16" height="16" rx="2" /><path d="M8 3v4M16 3v4M8 12h8M8 16h5" /></>),
  chart: (<><path d="M3 3v18h18" /><path d="M7 15l4-4 3 3 5-6" /></>),
  calendar: (<><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M3 9h18M8 2v4M16 2v4" /></>),
  refresh: (<><path d="M21 12a9 9 0 11-3-6.7L21 7" /><path d="M21 3v4h-4" /></>),
  truck: (<><path d="M1 4h14v11H1zM15 8h4l3 3v4h-7z" /><circle cx="6" cy="18" r="1.6" /><circle cx="18" cy="18" r="1.6" /></>),
  ban: (<><circle cx="12" cy="12" r="9" /><path d="M5.6 5.6l12.8 12.8" /></>),
  money: (<><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6 10v4M18 10v4" /></>),
  'chevron-left': (<path d="M15 6l-6 6 6 6" />),
  'chevron-right': (<path d="M9 6l6 6-6 6" />),
  close: (<path d="M6 6l12 12M18 6L6 18" />),
  grid: (<><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>),
  list: (<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />),
  lock: (<><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 018 0v4" /></>),
  star: (<path d="M12 3l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 18l-5.9 3 1.2-6.5L2.5 9.9 9 9z" />),
  // ── Menú del panel: un glifo distinto por sección ──
  layers: (<><path d="M12 3l9 5-9 5-9-5 9-5z" /><path d="M3 13l9 5 9-5" /><path d="M3 17.5l9 5 9-5" /></>),
  trend: (<><path d="M3 17l6-6 4 4 8-8" /><path d="M15 7h6v6" /></>),
  megaphone: (<><path d="M3 11v2a1 1 0 001 1h2l5 4V6L6 10H4a1 1 0 00-1 1z" /><path d="M15 8a5 5 0 010 8M18 5a9 9 0 010 14" /></>),
  form: (<><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 8h8M8 12h8" /><rect x="8" y="15" width="4" height="3" rx=".5" /></>),
  inbox: (<><path d="M22 12h-6l-2 3h-4l-2-3H2" /><path d="M5.5 5h13l3.5 7v6a2 2 0 01-2 2H4a2 2 0 01-2-2v-6z" /></>),
  heart: (<path d="M20.8 4.6a5.5 5.5 0 00-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 00-7.8 7.8L12 21.2l8.8-8.8a5.5 5.5 0 000-7.8z" />),
  percent: (<><path d="M19 5L5 19" /><circle cx="6.5" cy="6.5" r="2.5" /><circle cx="17.5" cy="17.5" r="2.5" /></>),
  gift: (<><rect x="3" y="8" width="18" height="4" rx="1" /><path d="M5 12v9h14v-9M12 8v13" /><path d="M12 8S10.5 3 7.5 4 8 8 12 8zM12 8s1.5-5 4.5-4S16 8 12 8z" /></>),
  crown: (<><path d="M3 7l4.5 4L12 4l4.5 7L21 7l-2 12H5z" /><path d="M5 19h14" /></>),
  activity: (<path d="M22 12h-4l-3 8L9 4l-3 8H2" />),
  box: (<><path d="M3 7l9-4 9 4v10l-9 4-9-4z" /><path d="M3 7l9 4 9-4M12 11v10" /><path d="M7.5 5l9 4" /></>),
  basket: (<><path d="M5 10h14l-1.5 10h-11z" /><path d="M8 10l4-6 4 6" /><path d="M10 14v3M14 14v3" /></>),
  factory: (<><path d="M2 20h20V9l-6 4V9l-6 4V4H4v16" /><path d="M8 17h.01M12 17h.01M16 17h.01" /></>),
  sliders: (<><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3" /><circle cx="4" cy="12" r="2" /><circle cx="12" cy="10" r="2" /><circle cx="20" cy="14" r="2" /></>),
  tag: (<><path d="M20.6 13.4l-7.2 7.2a2 2 0 01-2.8 0L2 12V2h10l8.6 8.6a2 2 0 010 2.8z" /><circle cx="7" cy="7" r="1.5" /></>),
  clipboard: (<><rect x="5" y="4" width="14" height="18" rx="2" /><rect x="9" y="2" width="6" height="4" rx="1" /><path d="M9 12h6M9 16h4" /></>),
  wallet: (<><path d="M20 7V5a2 2 0 00-2-2H5a2 2 0 00-2 2v14a2 2 0 002 2h13a2 2 0 002-2v-2" /><path d="M22 9h-6a3 3 0 000 6h6z" /><path d="M16 12h.01" /></>),
  register: (<><rect x="3" y="12" width="18" height="9" rx="1.5" /><path d="M6 12V6h8v6M14 8h4l1 4" /><path d="M7 16h2M11 16h2M15 16h2" /></>),
  receipt: (<><path d="M5 2h14v20l-3-2-2 2-2-2-2 2-2-2-3 2z" /><path d="M9 7h6M9 11h6M9 15h4" /></>),
  file: (<><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" /><path d="M14 2v6h6" /></>),
  sitemap: (<><rect x="9" y="2" width="6" height="5" rx="1" /><rect x="2" y="17" width="6" height="5" rx="1" /><rect x="16" y="17" width="6" height="5" rx="1" /><path d="M12 7v5M5 17v-5h14v5" /></>),
  translate: (<><path d="M4 5h8M8 3v2M10 5c0 4-3 7-6 8M6 9c1 2 3 4 6 5" /><path d="M13 21l4-10 4 10M14.5 17h5" /></>),
  send: (<><path d="M22 2L11 13" /><path d="M22 2l-7 20-4-9-9-4z" /></>),
  template: (<><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 8h18M8 8v13M12 12h6M12 16h6" /></>),
  store: (<><path d="M3 9l1.5-5h15L21 9" /><path d="M3 9a3 3 0 006 0 3 3 0 006 0 3 3 0 006 0" /><path d="M5 12v9h14v-9M10 21v-5h4v5" /></>),
  flag: (<><path d="M4 22V4" /><path d="M4 4h13l-2 4 2 4H4" /></>),
  card: (<><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M2 10h20M6 15h4" /></>),
  at: (<><circle cx="12" cy="12" r="4" /><path d="M16 8v5a3 3 0 006 0v-1a10 10 0 10-4 8" /></>),
  mail: (<><rect x="2" y="4" width="20" height="16" rx="2" /><path d="M2 8l10 5 10-5" /><path d="M16 16h3" /></>),
  message: (<><path d="M21 12a8 8 0 01-11.6 7.1L3 21l1.9-6.4A8 8 0 1121 12z" /><path d="M8 11h.01M12 11h.01M16 11h.01" /></>),
  key: (<><circle cx="7.5" cy="15.5" r="4.5" /><path d="M10.7 12.3L21 2M16 7l3 3M18.5 4.5l2 2" /></>),
  invoice: (<><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" /><path d="M14 2v6h6" /><path d="M12 11v7M14 12.5h-3a1.5 1.5 0 000 3h2a1.5 1.5 0 010 3H10" /></>),
  link: (<><path d="M10 13a5 5 0 007.5.5l3-3a5 5 0 00-7-7l-1.7 1.7" /><path d="M14 11a5 5 0 00-7.5-.5l-3 3a5 5 0 007 7l1.7-1.7" /></>),
  shield: (<><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><path d="M9 12l2 2 4-4" /></>),
  'map-pin': (<><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0116 0z" /><circle cx="12" cy="10" r="3" /></>),
  gauge: (<><path d="M3.5 18a10 10 0 1117 0" /><path d="M12 13l4-4" /><circle cx="12" cy="13" r="1.2" /></>),
  target: (<><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1" /></>),
  monitor: (<><rect x="2" y="3" width="20" height="14" rx="2" /><path d="M8 21h8M12 17v4" /></>),
  eye: (<><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>),
  summary: (<><rect x="3" y="3" width="18" height="18" rx="3" /><path d="M8 16v-3M12 16V8M16 16v-5" /></>),
  badge: (<><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="11" r="2" /><path d="M6 16a3 3 0 016 0M14 10h4M14 14h3" /></>),
  scale: (<><path d="M12 3v18M7 21h10" /><path d="M5 7h14" /><path d="M5 7l-3 7a3 3 0 006 0zM19 7l-3 7a3 3 0 006 0z" /></>),
}

export function Icon({ name, size = 18, ...rest }: { name: IconName; size?: number } & Omit<SVGProps<SVGSVGElement>, 'name'>) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false" {...rest}
    >
      {P[name]}
    </svg>
  )
}

/** Lista de todos los nombres de icono disponibles (para pickers visuales). */
export const ICON_NAMES = Object.keys(P) as IconName[]
