/**
 * HU-224b / HU-143 · Apariencia con IA: de una descripción («más minimalista y
 * en tonos verdes») a una PROPUESTA de tema dentro de los tokens existentes.
 *
 * Nunca se aplica sola: el panel abre el editor de temas con la propuesta para
 * previsualizarla; guardar crea un tema INACTIVO y activarlo es decisión del
 * comerciante (reversible: el tema activo no cambia). La salida se valida contra
 * los tokens (colores #RRGGBB, fuentes de lista cerrada) y el servidor CORRIGE el
 * contraste para cumplir WCAG AA en los pares clave.
 */
import type { AITaskInput } from './pipeline'
import type { OutputSpec } from './output'

export const THEME_DISPLAY_FONTS = ['cormorant', 'playfair', 'lora', 'merriweather'] as const
export const THEME_BODY_FONTS = ['dm-sans', 'inter', 'montserrat', 'nunito'] as const
export const THEME_COLOR_KEYS = [
  'color_primary', 'color_dark', 'color_cream', 'color_cream_warm', 'color_yellow', 'color_yellow_pale', 'color_text', 'color_price',
] as const
export type ThemeColorKey = (typeof THEME_COLOR_KEYS)[number]

const COLOR_HELP: Record<ThemeColorKey, string> = {
  color_primary: 'Color de marca: botones, enlaces y acentos.',
  color_dark: 'Variante oscura de la marca (hover, pie de página).',
  color_cream: 'Fondo principal del sitio (claro).',
  color_cream_warm: 'Fondo secundario de secciones (claro, cercano al principal).',
  color_yellow: 'Acento suave para destacados y etiquetas.',
  color_yellow_pale: 'Acento muy suave para fondos de avisos.',
  color_text: 'Color del texto sobre el fondo principal.',
  color_price: 'Color del precio en las fichas.',
}

export const THEME_PROPOSAL_SPEC: OutputSpec = {
  name: { type: 'string', description: 'Nombre corto del tema propuesto.', maxLength: 40, minLength: 2, required: true },
  rationale: { type: 'string', description: 'Una o dos frases explicando la propuesta.', maxLength: 300 },
  ...Object.fromEntries(THEME_COLOR_KEYS.map((k) => [k, { type: 'string', description: `${COLOR_HELP[k]} Formato #RRGGBB.`, maxLength: 7, minLength: 7, required: true }])),
  font_display: { type: 'string', description: 'Fuente de títulos.', maxLength: 20, enum: THEME_DISPLAY_FONTS, required: true },
  font_body: { type: 'string', description: 'Fuente de texto.', maxLength: 20, enum: THEME_BODY_FONTS, required: true },
}

export function themeProposalTask(p: { brief: string; current?: Partial<Record<ThemeColorKey | 'font_display' | 'font_body', string>>; storeName?: string; locale: string }): AITaskInput<Record<string, string>> {
  const current = p.current ? Object.entries(p.current).filter(([, v]) => typeof v === 'string').map(([k, v]) => `${k}: ${v}`).join('\n') : ''
  return {
    task: 'site_design',
    instructions: [
      `Tarea: proponer la apariencia (colores y fuentes) del sitio de la tienda${p.storeName ? ` «${p.storeName.slice(0, 80)}»` : ''} según la descripción del comerciante.`,
      `Escribe el nombre y la explicación en ${p.locale}.`,
      'Usa SOLO los tokens del contrato. Fondos claros, texto oscuro legible (contraste WCAG AA) y una marca con buen contraste sobre el fondo.',
      'Fuentes de títulos: cormorant (elegante), playfair (editorial), lora (cálida), merriweather (clásica). Fuentes de texto: dm-sans (moderna), inter (neutra), montserrat (geométrica), nunito (amable).',
    ].join('\n'),
    data: [
      { label: 'descripcion', text: p.brief.slice(0, 1500) },
      ...(current ? [{ label: 'tema_actual', text: current, pii: 'keep' as const }] : []),
    ],
    output: { name: 'theme_proposal', description: 'Propuesta de tema', spec: THEME_PROPOSAL_SPEC },
  }
}

// ── Contraste (WCAG 2.1) ─────────────────────────────────────────────────────

const HEX = /^#[0-9a-f]{6}$/i

function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

export function contrast(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}

/** Oscurece (o aclara) un color hasta alcanzar el contraste pedido sobre `bg`. PURO. */
export function ensureContrast(fg: string, bg: string, min: number): string {
  if (contrast(fg, bg) >= min) return fg.toLowerCase()
  const darker = lum(bg) > 0.5
  let rgb = [1, 3, 5].map((i) => parseInt(fg.slice(i, i + 2), 16))
  for (let step = 0; step < 40; step++) {
    rgb = rgb.map((v) => Math.max(0, Math.min(255, Math.round(darker ? v * 0.9 : v + (255 - v) * 0.1))))
    const hex = `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`
    if (contrast(hex, bg) >= min) return hex
  }
  return darker ? '#111111' : '#ffffff'
}

export interface ThemeProposal {
  name: string
  rationale: string
  colors: Record<ThemeColorKey, string>
  font_display: string
  font_body: string
  /** Tokens que el servidor ajustó para cumplir contraste. */
  adjusted: ThemeColorKey[]
}

/** Valida tokens y corrige contraste (texto 4.5, marca 3, botón 4.5). null si un color no es #RRGGBB. PURO. */
export function normalizeThemeProposal(raw: Record<string, string>): ThemeProposal | null {
  const colors = {} as Record<ThemeColorKey, string>
  for (const k of THEME_COLOR_KEYS) {
    const v = String(raw[k] ?? '').trim()
    if (!HEX.test(v)) return null
    colors[k] = v.toLowerCase()
  }
  const adjusted: ThemeColorKey[] = []
  const fix = (k: ThemeColorKey, bg: string, min: number) => {
    const v = ensureContrast(colors[k], bg, min)
    if (v !== colors[k]) { colors[k] = v; adjusted.push(k) }
  }
  // El fondo debe ser claro (los temas oscuros van por color_scheme, fuera de esta propuesta).
  if (lum(colors.color_cream) < 0.6) { colors.color_cream = '#fbfaf7'; adjusted.push('color_cream') }
  fix('color_text', colors.color_cream, 4.5)
  fix('color_primary', colors.color_cream, 4.5) // botón: fondo claro sobre la marca y marca como enlace
  fix('color_dark', colors.color_cream, 4.5)
  fix('color_price', colors.color_cream, 4.5)
  return {
    name: String(raw.name ?? 'Propuesta IA').slice(0, 40),
    rationale: String(raw.rationale ?? '').slice(0, 300),
    colors,
    font_display: (THEME_DISPLAY_FONTS as readonly string[]).includes(raw.font_display) ? raw.font_display : 'cormorant',
    font_body: (THEME_BODY_FONTS as readonly string[]).includes(raw.font_body) ? raw.font_body : 'dm-sans',
    adjusted,
  }
}
