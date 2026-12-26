import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyOrder, insertSql, setvalSql, compareCounts, maskDsn } from '../lib/promote-core.mjs'
import { parseTargetList } from '../lib/migrate-core.mjs'

test('HU-200 · padres antes que hijos; auto-referencias y ciclos', () => {
  const { order, cycles } = copyOrder(['order_items', 'orders', 'products', 'categories'], [
    { child: 'order_items', parent: 'orders' }, { child: 'order_items', parent: 'products' },
    { child: 'products', parent: 'categories' }, { child: 'categories', parent: 'categories' },
  ])
  assert.ok(order.indexOf('categories') < order.indexOf('products'))
  assert.ok(order.indexOf('orders') < order.indexOf('order_items'))
  assert.ok(order.indexOf('products') < order.indexOf('order_items'))
  assert.deepEqual(cycles, [])
  const c = copyOrder(['a', 'b', 'c'], [{ child: 'a', parent: 'b' }, { child: 'b', parent: 'a' }])
  assert.deepEqual(c.cycles, ['a', 'b'])
  assert.deepEqual(c.order, ['c', 'a', 'b'])
})

test('HU-200 · SQL idempotente y seguro', () => {
  assert.match(insertSql('orders', ['id', 'tenant_id']), /^insert into public\."orders" \("id", "tenant_id"\) overriding system value select .* on conflict do nothing$/)
  assert.throws(() => insertSql('orders; drop', ['id']))
  assert.match(setvalSql('orders', 'id'), /pg_get_serial_sequence\('public\.orders', 'id'\)/)
})

test('HU-200 · comparación de conteos y DSN sin credenciales', () => {
  const r = compareCounts({ orders: 3, products: 2 }, { orders: 3, products: 1 })
  assert.equal(r.ok, false)
  assert.deepEqual(r.missing.map((m) => m.table), ['products'])
  assert.equal(maskDsn('postgres://user:secreto@db.example.com:5432/postgres'), 'postgres://db.example.com:5432/postgres')
})

test('HU-200 AC-5 · lista de BDs dedicadas', () => {
  assert.deepEqual(parseTargetList(' postgres://a/x, postgres://b/y\npostgres://a/x\n\nnada'), ['postgres://a/x', 'postgres://b/y'])
  assert.deepEqual(parseTargetList(undefined), [])
})
