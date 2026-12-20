/**
 * CSV (RFC 4180 básico) compartido por todos los dominios: kernel (HU-195).
 * Antes vivía en `product-import`; ese módulo lo re-exporta por compatibilidad.
 */

/** Escapa una celda CSV (comillas, comas, saltos) según RFC4180. */
export function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/**
 * Serializa objetos a CSV con un orden de columnas dado (genérico, reutilizable
 * para respaldos de cualquier entidad — HU-125). Valores objeto/array → JSON.
 */
export function objectsToCsv(headers: string[], rows: Record<string, unknown>[]): string {
  const cell = (v: unknown) => csvCell(v != null && typeof v === 'object' ? JSON.stringify(v) : v)
  const lines = [headers.map(csvCell).join(',')]
  for (const r of rows) lines.push(headers.map((h) => cell(r[h])).join(','))
  return lines.join('\n')
}

/** Divide un texto CSV en filas de celdas. Tolera comillas dobles y CRLF. */
export function parseCsv(text: string, delimiter = ','): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  // Normaliza saltos y descarta BOM inicial.
  const s = text.replace(/^﻿/, '')

  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++ }  // comilla escapada ""
        else inQuotes = false
      } else field += c
    } else if (c === '"') {
      inQuotes = true
    } else if (c === delimiter) {
      row.push(field); field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++  // CRLF
      row.push(field); field = ''
      rows.push(row); row = []
    } else {
      field += c
    }
  }
  // Último campo/fila si el archivo no termina en salto.
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row) }
  return rows
}
