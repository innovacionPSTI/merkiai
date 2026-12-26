/**
 * Núcleo PURO del runner de migraciones (HU-363 · F1). Sin E/S: recibe la lista
 * de archivos (con su checksum) y lo ya registrado en `schema_migrations`, y
 * decide qué falta, qué cambió y arma el script psql de aplicación.
 */

/** Nombre de la tabla de registro (una por base; `plane` distingue tienda/plataforma). */
export const TABLE = 'public.schema_migrations'

/** Llave del bloqueo de sesión: dos ejecuciones nunca migran la misma base a la vez. */
export const LOCK_KEY = 'merkiai:migrate'

/** SQL idempotente que crea la tabla de registro (sin acceso para anon/authenticated). */
export const BOOTSTRAP_SQL = `create table if not exists ${TABLE} (
  plane text not null,
  file text not null,
  checksum text not null,
  applied_at timestamptz not null default now(),
  primary key (plane, file)
);
alter table ${TABLE} enable row level security;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on ${TABLE} from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then revoke all on ${TABLE} from authenticated; end if;
end $$;`

/**
 * Compara archivos vs. registro.
 * @param {{ plane: string, file: string, checksum: string }[]} files  en orden de aplicación
 * @param {{ plane: string, file: string, checksum: string }[]} applied filas de schema_migrations
 */
/**
 * HU-519 · checksums anteriores que se aceptan como equivalentes. Se usan cuando un
 * archivo ya aplicado se corrige sin cambiar su efecto en bases existentes (p. ej.
 * para que una base NUEVA se pueda crear desde cero). Así el runner no lo reporta como
 * modificado ni exige `--reapply-changed`.
 */
export const EQUIVALENT_CHECKSUMS = {
  'store:01_schema.sql': ['4f0a4f3bc7502300'],
  'store:e17/04_fk_compuestas.sql': ['a5779976c1f1b0d8'],
}

export function computePlan(files, applied, equivalents = EQUIVALENT_CHECKSUMS) {
  const done = new Map(applied.map((r) => [`${r.plane}:${r.file}`, r.checksum]))
  const pending = []
  const changed = []
  const upToDate = []
  for (const f of files) {
    const prev = done.get(`${f.plane}:${f.file}`)
    if (prev === undefined) pending.push(f)
    else if (prev !== f.checksum && !(equivalents[`${f.plane}:${f.file}`] ?? []).includes(prev)) changed.push(f)
    else upToDate.push(f)
  }
  return { pending, changed, upToDate }
}

/** Literal SQL seguro para textos controlados por nosotros (rutas/checksums). */
export function sqlLiteral(s) {
  return `'${String(s).replace(/'/g, "''")}'`
}

/** Ruta para `\i` de psql (comillas simples; soporta espacios). */
function psqlPath(p) {
  return `'${String(p).replace(/'/g, "\\'")}'`
}

/**
 * Script psql que aplica `toApply` en orden: cada archivo en su propia
 * transacción junto con su registro (o todo o nada por archivo), bajo un
 * bloqueo consultivo de sesión. Con ON_ERROR_STOP, un error aborta la
 * transacción en curso y la sesión (lo ya aplicado queda registrado).
 * @param {{ plane: string, file: string, checksum: string, path: string }[]} toApply
 */
export function buildApplyScript(toApply) {
  const out = ['\\set ON_ERROR_STOP on', '\\set QUIET on', BOOTSTRAP_SQL, `select pg_advisory_lock(hashtext(${sqlLiteral(LOCK_KEY)}));`]
  for (const f of toApply) {
    out.push(`\\echo → ${f.plane}/${f.file}`)
    out.push('begin;')
    out.push(`\\i ${psqlPath(f.path)}`)
    out.push(`insert into ${TABLE} (plane, file, checksum) values (${sqlLiteral(f.plane)}, ${sqlLiteral(f.file)}, ${sqlLiteral(f.checksum)})
  on conflict (plane, file) do update set checksum = excluded.checksum, applied_at = now();`)
    out.push('commit;')
  }
  out.push(`select pg_advisory_unlock(hashtext(${sqlLiteral(LOCK_KEY)}));`)
  return out.join('\n') + '\n'
}

/** Consulta que lista lo registrado (vacío si la tabla aún no existe). */
export const LIST_APPLIED_SQL = `select case when to_regclass('${TABLE}') is null then '' else (
  select coalesce(string_agg(plane || '|' || file || '|' || checksum, E'\\n'), '') from ${TABLE}
) end;`

/** Parsea la salida de LIST_APPLIED_SQL (`plane|file|checksum` por línea). */
export function parseApplied(text) {
  return String(text ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [plane, file, checksum] = l.split('|')
      return { plane, file, checksum }
    })
}

/** Resumen en Markdown para el log del workflow (GITHUB_STEP_SUMMARY). */
export function summaryMarkdown(label, plan, applied = false) {
  const rows = [
    `### Migraciones · ${label}`,
    '',
    `| Estado | Cantidad |`,
    `|---|---|`,
    `| Al día | ${plan.upToDate.length} |`,
    `| ${applied ? 'Aplicadas ahora' : 'Pendientes'} | ${plan.pending.length} |`,
    `| Modificadas después de aplicarse | ${plan.changed.length} |`,
  ]
  const list = (title, xs) => (xs.length ? ['', `**${title}:**`, ...xs.map((f) => `- \`${f.plane}/${f.file}\``)] : [])
  return [...rows, ...list(applied ? 'Aplicadas' : 'Pendientes', plan.pending), ...list('Modificadas', plan.changed)].join('\n') + '\n'
}

/** HU-200 AC-5 · Lista de DSN de BDs dedicadas (comas o saltos de línea; sin vacíos ni duplicados). */
export function parseTargetList(raw) {
  return [...new Set(String(raw ?? '').split(/[\n,]/).map((s) => s.trim()).filter((s) => /^postgres(ql)?:\/\//.test(s)))]
}
