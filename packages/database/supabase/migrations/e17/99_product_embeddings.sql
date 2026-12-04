-- =============================================================================
-- E16 · HU-137 / HU-473 / HU-119 — Embeddings de productos (pgvector) y búsqueda
-- semántica aislada por tienda.
-- =============================================================================
-- * Un vector por (tienda, producto, idioma). Dimensión fija 1024: Voyage y
--   Cohere la soportan, así que cambiar de proveedor = reindexar (no migrar).
-- * `model` guarda el modelo exacto: la búsqueda solo compara vectores del MISMO
--   modelo que la consulta (AC-5 reindexado controlado).
-- * HU-473 AC-1: el aislamiento lo hace la base (RLS + filtro por tenant del JWT
--   dentro de la función), nunca el prompt.
-- * HU-473 AC-2: solo productos activos (lo garantiza el join con products, que
--   además pasa por su propia RLS de lectura pública: active = true).
-- * Lectura del storefront (anon/authenticated con tenant en el JWT); escritura
--   solo desde el panel (claim is_admin).
-- Idempotente. Aplicar en el proyecto Supabase del PLANO DE TIENDA.
-- Requiere la extensión `vector` (Supabase: Database → Extensions → vector).
-- =============================================================================

create extension if not exists vector;

create table if not exists public.product_embeddings (
  tenant_id     uuid        not null,
  product_id    bigint      not null references public.products(id) on delete cascade,
  locale        text        not null default 'default',
  model         text        not null,
  embedding     vector(1024) not null,
  content_hash  text        not null,
  source        text        not null default 'catalog',
  updated_at    timestamptz not null default now(),
  primary key (tenant_id, product_id, locale)
);

-- Similitud coseno. HNSW sobre toda la tabla; el filtro por tenant se aplica en
-- la función (y la PK por tenant cubre las lecturas/escrituras por producto).
create index if not exists product_embeddings_hnsw_idx
  on public.product_embeddings using hnsw (embedding vector_cosine_ops);
create index if not exists product_embeddings_tenant_model_idx
  on public.product_embeddings (tenant_id, model, locale);

alter table public.product_embeddings enable row level security;

drop policy if exists product_embeddings_tenant_read on public.product_embeddings;
create policy product_embeddings_tenant_read on public.product_embeddings
  for select to anon, authenticated
  using (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid);

drop policy if exists product_embeddings_admin_all on public.product_embeddings;
create policy product_embeddings_admin_all on public.product_embeddings
  for all to authenticated
  using      (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid and coalesce((auth.jwt() ->> 'is_admin')::boolean, false));

-- Búsqueda por similitud (security INVOKER: aplica la RLS de quien consulta).
-- Devuelve ids de productos ACTIVOS de la tienda del JWT, del mismo modelo.
create or replace function public.match_product_embeddings(
  p_query          vector(1024),
  p_model          text,
  p_locale         text default 'default',
  p_limit          integer default 24,
  p_min_similarity double precision default 0.3
)
returns table (product_id bigint, similarity double precision)
language sql
stable
security invoker
set search_path = public
as $$
  select e.product_id, 1 - (e.embedding <=> p_query) as similarity
  from public.product_embeddings e
  join public.products p on p.id = e.product_id and p.tenant_id = e.tenant_id and p.active = true
  where e.tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    and e.model = p_model
    and e.locale = p_locale
    and 1 - (e.embedding <=> p_query) >= greatest(p_min_similarity, 0)
  order by e.embedding <=> p_query
  limit least(greatest(p_limit, 1), 50);
$$;

grant execute on function public.match_product_embeddings(vector, text, text, integer, double precision) to anon, authenticated;
