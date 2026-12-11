-- ============================================================================
-- e17/118 · E23 · HU-343 intranet: grupos de acceso y archivos privados.
--   · portal_groups / portal_group_members: grupos por correo (p. ej. docentes,
--     estudiantes); una página puede limitarse a uno o varios grupos.
--   · pages.access admite 'groups' + pages.access_groups.
--   · private_files + bucket privado `private`: los adjuntos de la intranet ya no
--     son URLs públicas; se sirven con una URL firmada de corta vida tras validar
--     sesión, membresía o grupo.
-- Aditiva e idempotente. Requiere e17/77 (RLS de storage) y e17/95 (pages.access).
-- ============================================================================

-- 1) Grupos de la intranet ----------------------------------------------------
create table if not exists public.portal_groups (
  id          bigint generated always as identity primary key,
  tenant_id   uuid        not null,
  name        text        not null check (char_length(name) between 2 and 60),
  created_at  timestamptz not null default now(),
  unique (tenant_id, name)
);
create index if not exists portal_groups_tenant_idx on public.portal_groups (tenant_id);

create table if not exists public.portal_group_members (
  tenant_id   uuid        not null,
  group_id    bigint      not null references public.portal_groups (id) on delete cascade,
  email       text        not null check (email = lower(email) and position('@' in email) > 1),
  created_at  timestamptz not null default now(),
  primary key (group_id, email)
);
create index if not exists portal_group_members_tenant_idx on public.portal_group_members (tenant_id, email);

alter table public.portal_groups enable row level security;
alter table public.portal_group_members enable row level security;
drop policy if exists portal_groups_admin_all on public.portal_groups;
create policy portal_groups_admin_all on public.portal_groups for all to authenticated
  using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));
drop policy if exists portal_group_members_admin_all on public.portal_group_members;
create policy portal_group_members_admin_all on public.portal_group_members for all to authenticated
  using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

-- 2) Páginas limitadas a grupos ------------------------------------------------
alter table public.pages add column if not exists access_groups bigint[];
alter table public.pages drop constraint if exists pages_access_check;
alter table public.pages add constraint pages_access_check check (access in ('public', 'authenticated', 'members', 'groups'));
comment on column public.pages.access_groups is 'HU-343: grupos (portal_groups.id) que ven la página cuando access = groups';

-- 3) Archivos privados ----------------------------------------------------------
create table if not exists public.private_files (
  id             uuid        primary key default gen_random_uuid(),
  tenant_id      uuid        not null,
  name           text        not null check (char_length(name) between 1 and 200),
  path           text        not null,
  mime           text        not null,
  size_bytes     bigint      not null check (size_bytes >= 0),
  access         text        not null default 'authenticated' check (access in ('authenticated', 'members', 'groups')),
  access_groups  bigint[],
  created_by     text,
  created_at     timestamptz not null default now(),
  unique (tenant_id, path)
);
create index if not exists private_files_tenant_idx on public.private_files (tenant_id, created_at desc);

alter table public.private_files enable row level security;
drop policy if exists private_files_admin_all on public.private_files;
create policy private_files_admin_all on public.private_files for all to authenticated
  using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

-- 4) Bucket privado (no público) y alta en el predicado de e17/77 ---------------
insert into storage.buckets (id, name, public) values ('private', 'private', false)
on conflict (id) do update set public = false;

create or replace function public.storage_tenant_can_write(p_bucket text, p_name text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select
    p_bucket in ('products', 'media', 'content', 'logos', 'banners', 'blog', 'private')
    and coalesce((auth.jwt() ->> 'is_admin')::boolean, false)
    and (auth.jwt() ->> 'tenant_id') is not null
    and (
      (storage.foldername(p_name))[1] = (auth.jwt() ->> 'tenant_id')
      or (
        p_bucket <> 'private'
        and coalesce(array_length(storage.foldername(p_name), 1), 0) = 0
        and (auth.jwt() ->> 'tenant_id') = '00000000-0000-0000-0000-000000000001'
      )
    )
$$;

-- Rollback:
--   drop table if exists public.private_files;
--   delete from storage.buckets where id = 'private';   -- (vacía el bucket antes)
--   alter table public.pages drop constraint if exists pages_access_check;
--   update public.pages set access = 'authenticated' where access = 'groups';
--   alter table public.pages add constraint pages_access_check check (access in ('public','authenticated','members'));
--   alter table public.pages drop column if exists access_groups;
--   drop table if exists public.portal_group_members; drop table if exists public.portal_groups;
--   (y restaurar storage_tenant_can_write de e17/77)
