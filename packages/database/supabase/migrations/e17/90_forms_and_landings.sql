-- =============================================================================
-- E21 · HU-320/321/324 — Bloque de formulario, bandeja de envíos y landings
-- =============================================================================
-- · `page_sections.section_type` admite 'form' (campos = section_items 'form_field').
-- · `form_submissions`: cada envío (lead) con los valores validados, origen
--   (página/bloque), atribución de campaña (UTM) y estado de gestión.
-- · `pages.og_image_url`: imagen para compartir la página (Open Graph).
-- Aditiva e idempotente. Plano de TIENDA.
-- =============================================================================

alter table public.page_sections drop constraint if exists page_sections_section_type_check;
alter table public.page_sections add constraint page_sections_section_type_check
  check (section_type in (
    'hero','text','cards','faq','cta','testimonials',
    'whatsapp','services','featured_products','best_sellers',
    'historia','blog_preview','newsletter',
    'content_section','columns','media_banner','spacer',
    'product_carousel','collection_list',
    'partial_ref',
    -- HU-320 · formulario configurable
    'form'
  ));

create table if not exists public.form_submissions (
  id          bigint generated always as identity primary key,
  tenant_id   uuid        not null,
  section_id  bigint,
  page_key    text,
  form_name   text,
  data        jsonb       not null default '{}'::jsonb,   -- [{ label, value }] en el orden del formulario
  email       text,
  utm         jsonb       not null default '{}'::jsonb,
  status      text        not null default 'new',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint form_submissions_status_chk check (status in ('new','read','archived'))
);
create index if not exists form_submissions_tenant_idx on public.form_submissions (tenant_id, created_at desc);
create index if not exists form_submissions_status_idx on public.form_submissions (tenant_id, status);

alter table public.form_submissions enable row level security;
drop policy if exists form_submissions_admin_all on public.form_submissions;
create policy form_submissions_admin_all on public.form_submissions for all to authenticated
  using (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

alter table public.pages add column if not exists og_image_url text;

comment on table public.form_submissions is 'HU-321: envíos de los bloques de formulario (leads).';
comment on column public.pages.og_image_url is 'HU-324: imagen Open Graph al compartir la página.';

-- Rollback:
--   drop table if exists public.form_submissions;
--   alter table public.pages drop column if exists og_image_url;
--   (y volver a crear el CHECK sin 'form' tras borrar esas secciones)
