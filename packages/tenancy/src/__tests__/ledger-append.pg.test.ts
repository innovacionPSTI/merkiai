/**
 * E18 · HU-177 AC-2/AC-4 · `ledger_append` contra un Postgres REAL.
 *
 * Corre solo con `RLS_TEST_DATABASE_URL` (job `rls-postgres` de CI). Crea una
 * tabla `stock_movements` mínima (sin FKs) y carga la función REAL desde la
 * migración `e17/87_ledger_atomic_by_location.sql`.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const URL = process.env.RLS_TEST_DATABASE_URL
const d = URL ? describe : describe.skip
const MIGRATION = join(__dirname, '../../../database/supabase/migrations/e17/87_ledger_atomic_by_location.sql')
const T = '00000000-0000-0000-0000-0000000000c1'

/** Solo la función (sin grants a roles que quizá no existan aquí). */
function functionSql(): string {
  const sql = readFileSync(MIGRATION, 'utf8')
  const m = sql.match(/create or replace function public\.ledger_append[\s\S]*?\n\$\$;/i)
  if (!m) throw new Error('ledger_append no encontrada en e17/87')
  return m[0]
}

const SETUP = `
drop table if exists public.stock_movements cascade;
create table public.stock_movements (
  id bigint generated always as identity primary key,
  tenant_id uuid not null, stock_item_id bigint not null, location_id bigint,
  movement_type text not null, direction text not null, qty numeric not null check (qty > 0),
  uom_id bigint, qty_base numeric not null, reason text, ref_type text, ref_id text,
  op_key text, created_by text, unit_cost numeric, created_at timestamptz not null default now()
);
create unique index stock_movements_opkey_uidx on public.stock_movements (tenant_id, op_key) where op_key is not null;
`

const row = (qtyBase: number, opKey: string, location = 1) => JSON.stringify({
  tenant_id: T, stock_item_id: 10, location_id: location, movement_type: qtyBase < 0 ? 'sale' : 'purchase',
  direction: qtyBase < 0 ? 'out' : 'in', qty: Math.abs(qtyBase), qty_base: qtyBase, op_key: opKey,
})

d('HU-177 · ledger_append contra Postgres real', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let a: any, b: any
  const call = (c: { query: (s: string, p: unknown[]) => Promise<{ rows: Array<{ id: number | null; status: string; available_after: string }> }> }, r: string, allow: boolean) =>
    c.query('select * from public.ledger_append($1::jsonb, $2)', [r, allow]).then((x) => x.rows[0])

  beforeAll(async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Client } = require('pg')
    a = new Client({ connectionString: URL }); b = new Client({ connectionString: URL })
    await a.connect(); await b.connect()
    await a.query(SETUP)
    await a.query(functionSql())
  })
  afterAll(async () => { await a?.end(); await b?.end() })
  beforeEach(async () => { await a.query('truncate public.stock_movements') })

  it('AC-2 · idempotente por op_key', async () => {
    expect((await call(a, row(5, 'in-1'), true)).status).toBe('applied')
    const again = await call(a, row(5, 'in-1'), true)
    expect(again.status).toBe('deduped')
    expect(Number(again.available_after)).toBe(5)
  })

  it('AC-2 · sin permiso de negativo, una salida mayor al disponible no se anexa', async () => {
    await call(a, row(2, 'in-2'), true)
    const r = await call(a, row(-3, 'out-2'), false)
    expect(r.status).toBe('insufficient')
    const { rows } = await a.query('select count(*)::int as n from public.stock_movements')
    expect(rows[0].n).toBe(1)
    expect((await call(a, row(-3, 'out-2b'), true)).status).toBe('applied') // con permiso sí (backorder)
  })

  it('AC-4 · dos salidas concurrentes no sobre-venden la misma sede', async () => {
    await call(a, row(5, 'in-3'), true)
    // Cada una pide 3 de 5: con el candado solo una puede pasar.
    await a.query('begin'); await b.query('begin')
    const first = await call(a, row(-3, 'out-a'), false)
    const pending = call(b, row(-3, 'out-b'), false) // espera el candado de `a`
    await new Promise((r) => setTimeout(r, 150))
    await a.query('commit')
    const second = await pending
    await b.query('commit')
    expect([first.status, second.status].sort()).toEqual(['applied', 'insufficient'])
    const { rows } = await a.query('select sum(qty_base)::numeric as s from public.stock_movements where location_id = 1')
    expect(Number(rows[0].s)).toBe(2)
  })

  it('AC-4 · el candado es por sede: otra ubicación no se bloquea ni se mezcla', async () => {
    await call(a, row(1, 'in-4', 1), true)
    await call(a, row(4, 'in-5', 2), true)
    expect((await call(a, row(-2, 'out-4', 1), false)).status).toBe('insufficient')
    expect((await call(a, row(-2, 'out-5', 2), false)).status).toBe('applied')
  })
})
