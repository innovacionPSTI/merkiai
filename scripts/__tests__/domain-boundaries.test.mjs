import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tablesInSql, writesInSource, importsInSource, analyzeRepo } from '../check-domain-boundaries.mjs'
import { moduleOwner, tableOwner, isPublicApi } from '../lib/domain-map.mjs'

test('HU-197 · tablas creadas en SQL', () => {
  const t = tablesInSql('create table if not exists public.foo (id int);\n-- create table bar (x int);\nCREATE TABLE "baz" (y int);')
  assert.deepEqual([...t].sort(), ['baz', 'foo'])
})

test('HU-197 · detecta escrituras encadenadas y no confunde lecturas', () => {
  const src = `
    await db.from('orders').select('*').eq('id', 1)
    await db.from('customers')
      .update({ a: 1 })
      .eq('id', 2)
    await t(db).from('stock_lots').insert({
      a: 1,
    })
    const x = await db.from('products').select('id')
    // db.from('coupons').delete()
  `
  assert.deepEqual([...writesInSource(src)].sort(), ['customers', 'stock_lots'])
})

test('HU-195 · resuelve importaciones relativas', () => {
  const i = importsInSource("import { a } from '../queries/orders'\nimport type { B } from './stock'\nimport x from '@supabase/x'", 'lib/bold-reconcile')
  assert.deepEqual([...i].sort(), ['lib/stock', 'queries/orders'])
})

test('mapa: dueños y API pública', () => {
  assert.equal(tableOwner('orders'), 'sales')
  assert.equal(moduleOwner('lib/stock'), 'inventory')
  assert.equal(moduleOwner('providers/payment/WompiGateway'), 'payments')
  assert.equal(moduleOwner('queries/seed'), 'orchestrator')
  assert.equal(moduleOwner('lib/csv'), 'kernel')
  assert.ok(isPublicApi('queries/orders', 'sales'))
  assert.ok(!isPublicApi('queries/abandoned-carts', 'sales'))
})

test('repo: toda tabla y todo módulo tienen dueño; la capa de dominio no usa Next', () => {
  const r = analyzeRepo()
  assert.deepEqual(r.problems, { unownedTables: [], dupTables: [], unownedModules: [], unknownTables: [], next: [], appDeep: [] })
  assert.ok(!r.writes.some((w) => w.startsWith('lib/') && w.includes('reconcile')), 'la conciliación ya no escribe pedidos directamente')
})
