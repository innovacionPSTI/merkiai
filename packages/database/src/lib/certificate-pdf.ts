/**
 * HU-323 · PDF de certificado sin dependencias (PDF 1.4, Helvetica estándar).
 *
 * A4 horizontal con doble marco, nombre de la entidad, título, titular, texto,
 * fecha, firmante y el código + URL de verificación. Texto en WinAnsi (latin-1:
 * tildes y ñ funcionan); el centrado usa las métricas reales de Helvetica.
 * PURO: misma entrada → mismos bytes (sin fecha de creación embebida).
 */

export interface CertificatePdfInput {
  entityName: string
  title: string
  holderName: string
  holderDocument?: string | null
  body?: string | null
  issuedAt: string          // ISO
  signerName?: string | null
  signerRole?: string | null
  code: string
  verifyUrl: string
  locale?: string
}

// Anchos de Helvetica (1/1000 em) para ASCII 32..126 (AFM estándar).
const W = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584]
const W_BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584]

/** Letra base para medir (á→a, Ñ→N…). */
function baseChar(c: string): string {
  return c.normalize('NFD').replace(/[̀-ͯ]/g, '')[0] ?? c
}

/** Ancho del texto en puntos. PURO. */
export function textWidth(text: string, size: number, bold = false): number {
  const table = bold ? W_BOLD : W
  let w = 0
  for (const ch of text) {
    const code = baseChar(ch).charCodeAt(0)
    w += code >= 32 && code <= 126 ? table[code - 32] : 556
  }
  return (w * size) / 1000
}

/** Parte un texto en líneas que caben en `maxWidth`. PURO. */
export function wrapText(text: string, size: number, maxWidth: number, bold = false): string[] {
  const out: string[] = []
  for (const para of text.split(/\n+/)) {
    let line = ''
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word
      if (textWidth(next, size, bold) > maxWidth && line) { out.push(line); line = word } else line = next
    }
    if (line) out.push(line)
  }
  return out
}

/** Escapa y codifica en WinAnsi (latin-1) para un string literal de PDF. */
function pdfString(text: string): string {
  let s = ''
  for (const ch of text) {
    const code = ch.charCodeAt(0)
    const c = code <= 0xff ? ch : baseChar(ch)
    if (c === '(' || c === ')' || c === '\\') s += '\\' + c
    else if (c.charCodeAt(0) < 32) s += ' '
    else if (c.charCodeAt(0) > 126) s += '\\' + c.charCodeAt(0).toString(8).padStart(3, '0')
    else s += c
  }
  return `(${s})`
}

function formatDate(iso: string, locale = 'es-CO'): string {
  try { return new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) } catch { return iso.slice(0, 10) }
}

/** Genera el PDF del certificado. PURO. */
export function renderCertificatePdf(input: CertificatePdfInput): Uint8Array {
  const PW = 842, PH = 595 // A4 horizontal
  const ops: string[] = []
  const centered = (text: string, y: number, size: number, bold = false, gray = 0) => {
    const x = (PW - textWidth(text, size, bold)) / 2
    ops.push(`${gray} g BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td ${pdfString(text)} Tj ET`)
  }
  // Marcos
  ops.push('0.15 0.15 0.15 RG 3 w 28 28 786 539 re S')
  ops.push('0.6 0.6 0.6 RG 0.8 w 40 40 762 515 re S')

  let y = 490
  centered(input.entityName.toUpperCase(), y, 14, true, 0.25); y -= 52
  for (const l of wrapText(input.title, 30, 660, true)) { centered(l, y, 30, true); y -= 36 }
  y -= 8
  centered('Se otorga a', y, 13, false, 0.35); y -= 34
  for (const l of wrapText(input.holderName, 26, 660, true)) { centered(l, y, 26, true); y -= 30 }
  if (input.holderDocument) { centered(input.holderDocument, y, 12, false, 0.35); y -= 22 }
  y -= 6
  for (const l of wrapText(input.body ?? '', 13, 600).slice(0, 5)) { centered(l, y, 13, false, 0.15); y -= 18 }

  // Firma y fecha
  const baseY = 120
  ops.push('0.3 0.3 0.3 RG 0.8 w 321 ' + (baseY + 16) + ' m 521 ' + (baseY + 16) + ' l S')
  if (input.signerName) centered(input.signerName, baseY, 12, true)
  if (input.signerRole) centered(input.signerRole, baseY - 16, 10, false, 0.35)
  centered(`Expedido el ${formatDate(input.issuedAt, input.locale)}`, 80, 10, false, 0.35)
  centered(`Código de verificación: ${input.code}  ·  ${input.verifyUrl}`, 60, 9, false, 0.35)

  const content = ops.join('\n')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    `<< /Title ${pdfString(`${input.title} - ${input.holderName}`)} /Producer (Merkiai) >>`,
  ]
  let pdf = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'
  const offsets: number[] = []
  objects.forEach((o, i) => { offsets.push(Buffer.byteLength(pdf, 'latin1')); pdf += `${i + 1} 0 obj\n${o}\nendobj\n` })
  const xref = Buffer.byteLength(pdf, 'latin1')
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new Uint8Array(Buffer.from(pdf, 'latin1'))
}
