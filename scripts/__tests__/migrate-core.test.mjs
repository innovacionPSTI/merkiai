import { test } from 'node:test'
import assert from 'node:assert/strict'
import { computePlan, buildApplyScript, parseApplied, summaryMarkdown, sqlLiteral } from '../lib/migrate-core.mjs'

const f = (file, checksum = 'aaa', plane = 'store') => ({ plane, file, checksum, path: `/repo/${file}` })

test('plan: pendientes, al día y modificadas, en el orden de los archivos', () => {
  const files = [f('01_schema.sql'), f('e17/81_x.sql', 'b1'), f('e17/82_y.sql', 'c1')]
  const applied = [{ plane: 'store', file: '01_schema.sql', checksum: 'aaa' }, { plane: 'store', file: 'e17/81_x.sql', checksum: 'OLD' }]
  const p = computePlan(files, applied)
  assert.deepEqual(p.upToDate.map((x) => x.file), ['01_schema.sql'])
  assert.deepEqual(p.changed.map((x) => x.file), ['e17/81_x.sql'])
  assert.deepEqual(p.pending.map((x) => x.file), ['e17/82_y.sql'])
})

test('plan: el registro de otro plano no cuenta', () => {
  const p = computePlan([f('01_x.sql', 'aaa', 'platform')], [{ plane: 'store', file: '01_x.sql', checksum: 'aaa' }])
  assert.equal(p.pending.length, 1)
})

test('script: bloqueo, una transacción por archivo con su registro, y desbloqueo', () => {
  const s = buildApplyScript([f('e17/82_y.sql', 'c1'), f("e17/83_o'k.sql", 'd1')])
  assert.match(s, /^\\set ON_ERROR_STOP on/)
  assert.match(s, /pg_advisory_lock/)
  const i1 = s.indexOf("\\i '/repo/e17/82_y.sql'")
  const reg1 = s.indexOf("'store', 'e17/82_y.sql', 'c1'")
  assert.ok(i1 > 0 && reg1 > i1, 'el registro va después de aplicar el archivo')
  assert.equal((s.match(/^begin;$/gm) ?? []).length, 2)
  assert.equal((s.match(/^commit;$/gm) ?? []).length, 2)
  assert.ok(s.includes("'e17/83_o''k.sql'"), 'escapa comillas en el registro')
  assert.ok(s.trim().endsWith("select pg_advisory_unlock(hashtext('merkiai:migrate'));"))
})

test('parseApplied tolera vacío y líneas en blanco', () => {
  assert.deepEqual(parseApplied(''), [])
  assert.deepEqual(parseApplied('store|01.sql|abc\n\nplatform|02.sql|def\n'), [
    { plane: 'store', file: '01.sql', checksum: 'abc' },
    { plane: 'platform', file: '02.sql', checksum: 'def' },
  ])
})

test('resumen markdown lista pendientes y modificadas', () => {
  const md = summaryMarkdown('tienda (plan)', { pending: [f('e17/82_y.sql')], changed: [f('e17/81_x.sql')], upToDate: [] })
  assert.match(md, /Pendientes \| 1/)
  assert.match(md, /`store\/e17\/82_y.sql`/)
  assert.match(md, /Modificadas/)
})

test('sqlLiteral escapa comillas simples', () => {
  assert.equal(sqlLiteral("a'b"), "'a''b'")
})

test('HU-519: un checksum anterior declarado equivalente no se reporta como modificado', () => {
  const files = [f('01_schema.sql', 'NEW'), f('e17/81_x.sql', 'b2')]
  const applied = [{ plane: 'store', file: '01_schema.sql', checksum: 'OLD' }, { plane: 'store', file: 'e17/81_x.sql', checksum: 'b1' }]
  const p = computePlan(files, applied, { 'store:01_schema.sql': ['OLD'] })
  assert.deepEqual(p.upToDate.map((x) => x.file), ['01_schema.sql'])
  assert.deepEqual(p.changed.map((x) => x.file), ['e17/81_x.sql'])
})
