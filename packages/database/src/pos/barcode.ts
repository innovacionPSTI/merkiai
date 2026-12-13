/**
 * E25 · HU-509 · Código de barras Code 128 (juego B, con cambio a C para
 * tramos numéricos largos) y etiquetas de precio. PURO: lo usan el admin
 * (imprimir etiquetas) y las pruebas. Salida en SVG, sin dependencias.
 */

/** Anchos de barra/espacio de los 107 símbolos (0–105 + parada de 7 módulos). */
const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
]
const START_B = 104, START_C = 105, CODE_C = 99, CODE_B = 100, STOP = 106

/** ¿El texto se puede codificar en Code 128 B (ASCII imprimible)? */
export const isCode128Text = (s: string) => s.length > 0 && s.length <= 48 && /^[\x20-\x7e]+$/.test(s)

/** Valores de símbolo (con inicio, checksum y parada). Usa juego C en tramos de ≥4 dígitos pares. */
export function code128Values(text: string): number[] {
  if (!isCode128Text(text)) throw new Error('Texto no codificable en Code 128')
  const out: number[] = []
  let set: 'B' | 'C'
  let i = 0
  const digitRun = (from: number) => { let n = 0; while (from + n < text.length && /\d/.test(text[from + n])) n++; return n }
  const startRun = digitRun(0)
  if (startRun >= 4 && startRun % 2 === 0 || startRun === text.length && startRun >= 2 && startRun % 2 === 0) { out.push(START_C); set = 'C' } else { out.push(START_B); set = 'B' }
  while (i < text.length) {
    if (set === 'C') {
      const run = digitRun(i)
      if (run >= 2) { out.push(Number(text.slice(i, i + 2))); i += 2; continue }
      out.push(CODE_B); set = 'B'; continue
    }
    const run = digitRun(i)
    // Cambia a C si quedan ≥4 dígitos en par (o el resto son dígitos pares).
    if (run >= 4 && (run % 2 === 0 || i + run < text.length)) {
      if (run % 2 === 1) { out.push(text.charCodeAt(i) - 32); i++ }
      out.push(CODE_C); set = 'C'; continue
    }
    out.push(text.charCodeAt(i) - 32); i++
  }
  const check = out.reduce((sum, v, k) => sum + v * (k === 0 ? 1 : k), 0) % 103
  return [...out, check, STOP]
}

/** Módulos (true = barra) del código, con zonas mudas de 10 módulos. */
export function code128Modules(text: string): boolean[] {
  const mods: boolean[] = Array(10).fill(false)
  for (const v of code128Values(text)) {
    const p = PATTERNS[v]
    for (let k = 0; k < p.length; k++) for (let n = 0; n < Number(p[k]); n++) mods.push(k % 2 === 0)
  }
  return [...mods, ...Array(10).fill(false)]
}

/** SVG del código (escala por módulo y alto en unidades del viewBox). */
export function code128Svg(text: string, opts: { height?: number; module?: number } = {}): string {
  const mods = code128Modules(text)
  const m = opts.module ?? 2, h = opts.height ?? 60
  let x = 0, d = ''
  while (x < mods.length) {
    if (mods[x]) { let w = 0; while (mods[x + w]) w++; d += `M${x * m} 0h${w * m}v${h}h${-w * m}z`; x += w } else x++
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${mods.length * m} ${h}" preserveAspectRatio="none" role="img" aria-label="${text.replace(/[<>&"]/g, '')}"><path d="${d}" fill="#000"/></svg>`
}

export interface LabelItem { name: string; variantLabel?: string | null; price: string; code: string | null; copies: number }

/** Expande las copias y separa los que no tienen código válido. PURA. */
export function expandLabels(items: LabelItem[], maxTotal = 1000): { labels: LabelItem[]; missing: LabelItem[] } {
  const labels: LabelItem[] = []
  const missing: LabelItem[] = []
  for (const it of items) {
    if (!it.code || !isCode128Text(it.code)) { missing.push(it); continue }
    const n = Math.max(0, Math.min(500, Math.floor(it.copies)))
    for (let k = 0; k < n && labels.length < maxTotal; k++) labels.push(it)
  }
  return { labels, missing }
}
