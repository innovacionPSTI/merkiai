/**
 * HU-444 AC-1…AC-4 · `withTenant` contra un Postgres REAL.
 *
 * Corre solo si `RLS_TEST_DATABASE_URL` está definido (job `rls-postgres` de CI,
 * contenedor postgres:16). Emula lo mínimo de Supabase (roles + `auth.jwt()`) y
 * aplica las políticas REALES de `products` copiadas de las migraciones
 * (`e17/02_rls_catalog.sql` y `e17/09_rls_admin.sql`), para verificar que aíslan
 * igual que vía PostgREST.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { withTenant, type SqlClient } from '../index'

const URL = process.env.RLS_TEST_DATABASE_URL
const d = URL ? describe : describe.skip

const MIGRATIONS = join(__dirname, '../../../database/supabase/migrations/e17')
const T_A = '00000000-0000-0000-0000-00000000000a'
const T_B = '00000000-0000-0000-0000-00000000000b'

/** Extrae `create policy <name> … ;` de un archivo de migración. */
function policy(file: string, name: string): string {
  const sql = readFileSync(join(MIGRATIONS, file), 'utf8')
  const m = sql.match(new RegExp(`create policy ${name}[\\s\\S]*?;`, 'i'))
  if (!m) throw new Error(`política ${name} no encontrada en ${file}`)
  return m[0]
}

const SHIM = `
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists auth;
-- Igual que Supabase: lee los claims de la transacción.
create or replace function auth.jwt() returns jsonb language sql stable as $f$
  select coalesce(nullif(current_setting('request.jwt.claim', true), ''), nullif(current_setting('request.jwt.claims', true), ''))::jsonb
$f$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.jwt() to anon, authenticated, service_role;
drop table if exists public.products cascade;
create table public.products (id serial primary key, tenant_id uuid not null, name text not null, active boolean not null default true);
alter table public.products enable row level security;
grant select, insert, update, delete on public.products to anon, authenticated, service_role;
grant usage on sequence public.products_id_seq to authenticated, service_role;
`

d('HU-444 · withTenant contra Postgres real', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let client: any
  const conn = (): SqlClient => client

  beforeAll(async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Client } = require('pg')
    client = new Client({ connectionString: URL })
    await client.connect()
    await client.query(SHIM)
    await client.query(policy('02_rls_catalog.sql', 'products_tenant_read'))
    await client.query(policy('09_rls_admin.sql', 'products_admin_all'))
    await client.query(`insert into public.products (tenant_id, name, active) values
      ('${T_A}', 'A1', true), ('${T_A}', 'A-inactivo', false), ('${T_B}', 'B1', true)`)
  })

  afterAll(async () => { await client?.end() })

  const names = (rows: Array<{ name: string }>) => rows.map((r) => r.name).sort()

  it('AC-1 · anon del tenant A solo ve productos activos de A', async () => {
    const rows = await withTenant(conn(), { role: 'anon', tenantId: T_A }, async (tx) => (await tx.query('select name from public.products')).rows)
    expect(names(rows)).toEqual(['A1'])
  })

  it('AC-1 · admin del tenant B ve todo B (incl. inactivos) y nada de A', async () => {
    const rows = await withTenant(conn(), { role: 'authenticated', tenantId: T_B, userId: 'admin', claims: { is_admin: true } },
      async (tx) => (await tx.query('select name from public.products')).rows)
    expect(names(rows)).toEqual(['B1'])
  })

  it('AC-1 · admin de A no puede escribir en B (with check)', async () => {
    await expect(withTenant(conn(), { role: 'authenticated', tenantId: T_A, claims: { is_admin: true } },
      (tx) => tx.query(`insert into public.products (tenant_id, name) values ('${T_B}', 'intruso')`))).rejects.toThrow(/row-level security/i)
  })

  it('AC-3 · authenticated sin is_admin no puede escribir', async () => {
    await expect(withTenant(conn(), { role: 'authenticated', tenantId: T_A, userId: 'u1' },
      (tx) => tx.query(`insert into public.products (tenant_id, name) values ('${T_A}', 'x')`))).rejects.toThrow(/row-level security/i)
  })

  it('AC-3 · service_role (explícito) omite RLS', async () => {
    const rows = await withTenant(conn(), { role: 'service_role', allowServiceRole: true }, async (tx) => (await tx.query('select name from public.products')).rows)
    expect(names(rows)).toEqual(['A-inactivo', 'A1', 'B1'])
  })

  it('AC-2 · la conexión reutilizada no hereda rol ni tenant', async () => {
    await withTenant(conn(), { role: 'authenticated', tenantId: T_A, claims: { is_admin: true } }, async () => undefined)
    const { rows } = await client.query("select current_user as u, coalesce(current_setting('request.jwt.claims', true), '') as c")
    expect(rows[0].u).not.toBe('authenticated')
    expect(rows[0].c).toBe('')
  })

  it('AC-2 · tras un error (rollback) tampoco queda contexto', async () => {
    await expect(withTenant(conn(), { role: 'anon', tenantId: T_A }, (tx) => tx.query('select 1/0'))).rejects.toThrow()
    const { rows } = await client.query("select current_user as u, coalesce(current_setting('request.jwt.claims', true), '') as c")
    expect(rows[0].u).not.toBe('anon')
    expect(rows[0].c).toBe('')
  })
})
