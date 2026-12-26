/**
 * E17 · HU-200 AC-4 · Núcleo PURO de la promoción de una tienda de la BD
 * compartida a una BD dedicada (sin E/S): orden de copia por dependencias,
 * SQL de inserción idempotente y comparación de conteos.
 */

/**
 * Orden topológico de tablas: los padres antes que los hijos (FK hijo → padre).
 * Las auto-referencias se ignoran (se copian en la misma sentencia). Si hay un
 * ciclo entre tablas distintas, las que quedan se agregan al final en orden
 * alfabético y se reportan en `cycles` (la copia las difiere con
 * `session_replication_role = replica` cuando el rol lo permite).
 * @param {string[]} tables
 * @param {Array<{ child: string, parent: string }>} fks
 */
export function copyOrder(tables, fks) {
  const set = new Set(tables)
  const deps = new Map(tables.map((t) => [t, new Set()]))
  for (const { child, parent } of fks) {
    if (child === parent || !set.has(child) || !set.has(parent)) continue
    deps.get(child).add(parent)
  }
  const order = []
  const done = new Set()
  let progressed = true
  while (progressed) {
    progressed = false
    for (const t of [...tables].sort()) {
      if (done.has(t)) continue
      if ([...deps.get(t)].every((p) => done.has(p))) { order.push(t); done.add(t); progressed = true }
    }
  }
  const cycles = tables.filter((t) => !done.has(t)).sort()
  return { order: [...order, ...cycles], cycles }
}

const ident = (s) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`identificador inválido: ${s}`)
  return `"${s}"`
}

/** INSERT idempotente desde un lote JSON (columnas no generadas). */
export function insertSql(table, columns) {
  const cols = columns.map(ident).join(', ')
  return `insert into public.${ident(table)} (${cols}) overriding system value select ${cols} from json_populate_recordset(null::public.${ident(table)}, $1::json) on conflict do nothing`
}

/** Ajusta la secuencia de una columna serial/identity al máximo copiado (nunca la baja). */
export function setvalSql(table, column) {
  const seq = `pg_get_serial_sequence('public.${table}', '${column}')`
  return `select case when ${seq} is null then null else setval(${seq}, greatest((select coalesce(max(${ident(column)}), 1) from public.${ident(table)}), 1), true) end`
}

/** Compara conteos por tabla. `ok` si el destino tiene al menos lo del origen. */
export function compareCounts(source, target) {
  const rows = Object.keys(source).sort().map((t) => ({ table: t, source: source[t], target: target[t] ?? 0 }))
  const missing = rows.filter((r) => r.target < r.source)
  return { rows, missing, ok: missing.length === 0 }
}

/** Oculta credenciales de un DSN para mostrarlo en logs. */
export function maskDsn(url) {
  try {
    const u = new URL(url)
    return `${u.protocol}//${u.hostname}${u.port ? `:${u.port}` : ''}${u.pathname}`
  } catch { return '(dsn inválido)' }
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
