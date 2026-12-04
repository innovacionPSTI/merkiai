import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyze, missingIndexes } from '../check-tenant-indexes.mjs'

const run = (...sqls) => { const st = { tenantTables: new Set(), indexed: new Set(), dropped: new Set() }; sqls.forEach((s) => analyze(s, st)); return st }

test('tabla con tenant_id sin índice se reporta', () => {
  const st = run('create table public.a (id bigint primary key, tenant_id uuid not null, x text);')
  assert.deepEqual(missingIndexes(st), ['a'])
})

test('índice que empieza por tenant_id (también compuesto y en otra migración) la cubre', () => {
  const st = run('create table a (id int, tenant_id uuid);', 'create index if not exists a_t on public.a (tenant_id, created_at desc);')
  assert.deepEqual(missingIndexes(st), [])
})

test('índice que NO empieza por tenant_id no cuenta', () => {
  const st = run('create table a (id int, tenant_id uuid, b int);', 'create index a_b on a (b, tenant_id);')
  assert.deepEqual(missingIndexes(st), ['a'])
})

test('PK/UNIQUE en línea o por columna cuentan', () => {
  const st = run(
    'create table s (tenant_id uuid primary key, x int);',
    'create table u (id int, tenant_id uuid not null, slug text, unique (tenant_id, slug));',
  )
  assert.deepEqual(missingIndexes(st), [])
})

test('bloque DO con array y format() (como e17/01)', () => {
  const st = run(`do $$ declare t text; begin
    foreach t in array array['products','orders'] loop
      execute format('alter table public.%I add column if not exists tenant_id uuid not null default %L', t, 'x');
      execute format('create index if not exists %I on public.%I (tenant_id)', t || '_tenant_id_idx', t);
    end loop; end $$;`)
  assert.deepEqual([...st.tenantTables].sort(), ['orders', 'products'])
  assert.deepEqual(missingIndexes(st), [])
})

test('comentarios y drop table', () => {
  const st = run('-- create table z (tenant_id uuid);\ncreate table y (tenant_id uuid);', 'drop table if exists y;')
  assert.deepEqual(missingIndexes(st), [])
})
