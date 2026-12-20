-- E14 · HU-133 · Respaldos programados del sitio y los datos (+ HU-123 v2 restauración).
--
--   · store_config.backup_schedule ('off' | 'daily' | 'weekly') y backup_retention (1–60):
--     cada tienda decide si quiere respaldos automáticos y cuántos conservar.
--   · site_backups: registro de cada respaldo (archivo JSON en el bucket privado
--     `private`, bajo la carpeta de la tienda `<tenant>/backups/`, e17/118).
--   · El barrido diario de la consola (retención) llama al panel, que crea los
--     respaldos vencidos y borra los que exceden la retención.
--
-- Aditiva e idempotente. Requiere e17/118 (bucket `private`). Sin variables nuevas.

alter table public.store_config add column if not exists backup_schedule text not null default 'off';
alter table public.store_config add column if not exists backup_retention integer not null default 7;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'store_config_backup_schedule_chk') then
    alter table public.store_config add constraint store_config_backup_schedule_chk check (backup_schedule in ('off', 'daily', 'weekly'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'store_config_backup_retention_chk') then
    alter table public.store_config add constraint store_config_backup_retention_chk check (backup_retention between 1 and 60);
  end if;
end $$;

create table if not exists public.site_backups (
  id              bigint generated always as identity primary key,
  tenant_id       uuid         not null,
  created_at      timestamptz  not null default now(),
  path            text         not null,
  size_bytes      integer      not null default 0,
  schema_version  integer      not null default 1,
  trigger         text         not null default 'manual' check (trigger in ('manual', 'scheduled')),
  created_by      text,
  summary         jsonb        not null default '{}'::jsonb
);
create index if not exists site_backups_tenant_idx on public.site_backups (tenant_id, created_at desc);

alter table public.site_backups enable row level security;
drop policy if exists site_backups_admin_all on public.site_backups;
create policy site_backups_admin_all on public.site_backups for all to authenticated
  using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

comment on table public.site_backups is 'HU-133 · respaldos del sitio y los datos (archivo en el bucket privado).';

-- Rollback:
--   drop table if exists public.site_backups;
--   alter table public.store_config drop constraint if exists store_config_backup_schedule_chk,
--     drop constraint if exists store_config_backup_retention_chk,
--     drop column if exists backup_schedule, drop column if exists backup_retention;
--   (vacía antes la carpeta <tenant>/backups/ del bucket `private`)
