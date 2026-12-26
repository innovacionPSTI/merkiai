#!/usr/bin/env node
/**
 * E17 · HU-200 AC-4 · Promueve una tienda de la BD compartida a su BD dedicada.
 *
 * Copia TODAS las filas de la tienda (`tenant_id = <id>`) de cada tabla del
 * plano de tienda, en orden de dependencias, con inserciones idempotentes
 * (`on conflict do nothing`): se puede repetir sin duplicar. No borra nada del
 * origen salvo que se pida explícitamente (`--purge-source`), así la promoción
 * es reversible mientras no se purgue: basta con devolver `db_ref` a compartido.
 *
 * Pasos (runbook en docs/PROMOCION-BD-DEDICADA.md):
 *   1. Migrar la BD dedicada:  DEDICATED_DATABASE_URLS=<dsn> node scripts/migrate.mjs --plane store --apply
 *   2. Plan:                   node scripts/promote-tenant.mjs --tenant <uuid>
 *   3. Copiar:                 node scripts/promote-tenant.mjs --tenant <uuid> --apply
 *   4. Verificar conteos:      node scripts/promote-tenant.mjs --tenant <uuid> --verify
 *   5. En la consola: registrar el destino dedicado y cambiar `db_ref` (queda auditado).
 *   6. (Opcional, días después) purgar el origen:
 *                              node scripts/promote-tenant.mjs --tenant <uuid> --purge-source --confirm <uuid>
 *
 * Conexiones por variables de entorno (nunca por argumentos, para no dejar el DSN
 * en el historial): PROMOTE_SOURCE_URL (BD compartida) y PROMOTE_TARGET_URL (dedicada).
 * Usa `pg` del propio repo (dependencia de packages/tenancy).
 */
import { createRequire } from 'node:module'
import { writeFileSync, appendFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { copyOrder, insertSql, setvalSql, compareCounts, maskDsn, UUID } from './lib/promote-core.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pg = createRequire(join(ROOT, 'packages/tenancy/package.json'))('pg')

const argv = process.argv.slice(2)
const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined }
const has = (n) => argv.includes(n)
const fail = (m) => { console.error(`✗ ${m}`); process.exit(1) }

const tenant = arg('--tenant')
if (!tenant || !UUID.test(tenant)) fail('Indica --tenant <uuid de la tienda>.')
const mode = has('--purge-source') ? 'purge' : has('--verify') ? 'verify' : has('--apply') ? 'apply' : 'plan'
if (mode === 'purge' && arg('--confirm') !== tenant) fail('Para purgar el origen repite el id con --confirm <uuid>. Esta acción no se puede deshacer.')
const BATCH = Math.max(100, Number(arg('--batch') ?? 1000))

const SRC = process.env.PROMOTE_SOURCE_URL
const DST = process.env.PROMOTE_TARGET_URL
if (!SRC) fail('Define PROMOTE_SOURCE_URL (BD compartida de tienda).')
if (!DST) fail('Define PROMOTE_TARGET_URL (BD dedicada, ya migrada).')
if (DST && maskDsn(SRC) === maskDsn(DST)) fail('El origen y el destino son la misma base.')

const TABLES_SQL = `select c.table_name from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
  where c.table_schema = 'public' and c.column_name = 'tenant_id' and t.table_type = 'BASE TABLE' order by 1`
const FKS_SQL = `select cl.relname as child, pl.relname as parent from pg_constraint k
  join pg_class cl on cl.oid = k.conrelid join pg_namespace cn on cn.oid = cl.relnamespace
  join pg_class pl on pl.oid = k.confrelid join pg_namespace pn on pn.oid = pl.relnamespace
  where k.contype = 'f' and cn.nspname = 'public' and pn.nspname = 'public'`
const EXTERNAL_FKS_SQL = `select cl.relname as child, pn.nspname || '.' || pl.relname as parent from pg_constraint k
  join pg_class cl on cl.oid = k.conrelid join pg_namespace cn on cn.oid = cl.relnamespace
  join pg_class pl on pl.oid = k.confrelid join pg_namespace pn on pn.oid = pl.relnamespace
  where k.contype = 'f' and cn.nspname = 'public' and pn.nspname <> 'public'`
const COLS_SQL = `select table_name, column_name, (is_identity = 'YES' or column_default like 'nextval(%') as serial
  from information_schema.columns where table_schema = 'public' and is_generated = 'NEVER' order by table_name, ordinal_position`

async function connect(url) { const c = new pg.Client({ connectionString: url }); await c.connect(); return c }

async function counts(c, tables) {
  const out = {}
  for (const t of tables) {
    const r = await c.query(`select count(*)::int as n from public."${t}" where tenant_id = $1`, [tenant]).catch(() => ({ rows: [{ n: -1 }] }))
    out[t] = r.rows[0].n
  }
  return out
}

function report(obj) {
  const file = join(process.cwd(), `promocion-${tenant}-${mode}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
  writeFileSync(file, JSON.stringify({ tenant, mode, source: maskDsn(SRC), target: DST ? maskDsn(DST) : null, at: new Date().toISOString(), ...obj }, null, 2))
  console.log(`  Informe: ${file}`)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Promoción ${tenant} (${mode})\n\n\`\`\`json\n${JSON.stringify(obj, null, 2).slice(0, 6000)}\n\`\`\`\n`)
}

const src = await connect(SRC)
const dst = await connect(DST)
try {
  const tables = (await src.query(TABLES_SQL)).rows.map((r) => r.table_name)
  const { order, cycles } = copyOrder(tables, (await src.query(FKS_SQL)).rows)
  const external = (await src.query(EXTERNAL_FKS_SQL)).rows
  const srcCounts = await counts(src, order)
  const total = Object.values(srcCounts).filter((n) => n > 0).reduce((a, b) => a + b, 0)
  console.log(`Tienda ${tenant} · origen ${maskDsn(SRC)}${DST ? ` → destino ${maskDsn(DST)}` : ''}`)
  console.log(`  ${order.length} tablas · ${total} filas de la tienda${cycles.length ? ` · ciclos: ${cycles.join(', ')}` : ''}`)
  if (external.length) console.log(`  ⚠ referencias fuera de public (deben existir en el destino): ${[...new Set(external.map((e) => `${e.child}→${e.parent}`))].join(', ')}`)

  if (mode === 'plan') {
    for (const t of order) if (srcCounts[t] > 0) console.log(`    ${t}: ${srcCounts[t]}`)
    report({ order, cycles, external, counts: srcCounts, total })
    console.log('✓ Plan listo. Usa --apply para copiar.')
  } else if (mode === 'apply') {
    const dstTables = new Set((await dst.query(TABLES_SQL)).rows.map((r) => r.table_name))
    const missingTables = order.filter((t) => srcCounts[t] > 0 && !dstTables.has(t))
    if (missingTables.length) fail(`El destino no tiene estas tablas (migra primero la BD dedicada): ${missingTables.join(', ')}`)
    const dstCols = new Map()
    for (const r of (await dst.query(COLS_SQL)).rows) {
      if (!dstCols.has(r.table_name)) dstCols.set(r.table_name, [])
      dstCols.get(r.table_name).push(r)
    }
    await dst.query('begin')
    const replica = await dst.query('set local session_replication_role = replica').then(() => true, async () => { await dst.query('rollback'); await dst.query('begin'); return false })
    const copied = {}
    try {
      for (const t of order) {
        if (!(srcCounts[t] > 0)) continue
        const cols = (dstCols.get(t) ?? []).map((c) => c.column_name)
        const sql = insertSql(t, cols)
        let offset = 0, n = 0
        for (;;) {
          const { rows } = await src.query(`select * from public."${t}" where tenant_id = $1 order by 1 limit ${BATCH} offset ${offset}`, [tenant])
          if (!rows.length) break
          const r = await dst.query(sql, [JSON.stringify(rows)])
          n += r.rowCount ?? 0; offset += rows.length
          if (rows.length < BATCH) break
        }
        copied[t] = n
        for (const c of dstCols.get(t) ?? []) if (c.serial) await dst.query(setvalSql(t, c.column_name))
        console.log(`    ${t}: ${n} nuevas de ${srcCounts[t]}`)
      }
      await dst.query('commit')
    } catch (e) {
      await dst.query('rollback').catch(() => {})
      fail(`Falló la copia (no quedó nada a medias en el destino): ${e.message}`)
    }
    report({ order, replica, copied, sourceCounts: srcCounts })
    console.log(`✓ Copia completa${replica ? '' : ' (sin modo réplica: se respetó el orden de dependencias)'}. Siguiente: --verify.`)
  } else if (mode === 'verify') {
    const cmp = compareCounts(Object.fromEntries(Object.entries(srcCounts).filter(([, n]) => n > 0)), await counts(dst, order))
    for (const r of cmp.rows) console.log(`    ${r.target >= r.source ? '✓' : '✗'} ${r.table}: origen ${r.source} · destino ${r.target}`)
    report(cmp)
    if (!cmp.ok) fail(`${cmp.missing.length} tabla(s) con filas faltantes en el destino. Repite --apply.`)
    console.log('✓ El destino tiene todos los datos. Ya puedes cambiar db_ref en la consola.')
  } else {
    // Purga solo si el destino ya tiene todo (nunca se borra lo que no se copió).
    const cmp = compareCounts(Object.fromEntries(Object.entries(srcCounts).filter(([, n]) => n > 0)), await counts(dst, order))
    if (!cmp.ok) fail(`El destino no tiene todos los datos (${cmp.missing.map((m) => m.table).join(', ')}). No se purgó nada.`)
    await src.query('begin')
    const deleted = {}
    try {
      for (const t of [...order].reverse()) {
        if (!(srcCounts[t] > 0)) continue
        const r = await src.query(`delete from public."${t}" where tenant_id = $1`, [tenant])
        deleted[t] = r.rowCount ?? 0
      }
      await src.query('commit')
    } catch (e) {
      await src.query('rollback').catch(() => {})
      fail(`No se purgó nada: ${e.message}`)
    }
    report({ deleted })
    console.log('✓ Origen purgado.')
  }
} finally {
  await src.end().catch(() => {})
  await dst.end().catch(() => {})
}
