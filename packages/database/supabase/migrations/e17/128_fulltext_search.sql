-- ============================================================================
-- e17/128 · E23 · HU-342 · Búsqueda de texto completo en español.
--   - merkiai_fold(): minúsculas sin tildes (inmutable, sin depender de la
--     extensión unaccent) → «canción» y «cancion» coinciden.
--   - Columnas generadas `search_tsv` (diccionario español: «zapatos» encuentra
--     «zapato») con índice GIN en entradas del blog, registros de colecciones y
--     productos.
--   - merkiai_search_query(): arma la consulta con prefijo («cafe» → «cafetera»)
--     a partir del texto del visitante, sin operadores inyectables.
--   - search_fulltext(): busca en las tres fuentes con RLS de quien llama
--     (security invoker) y devuelve el puntaje (ts_rank).
-- Aditiva e idempotente. El buscador del sitio la usa si existe; sin ella sigue
-- con la búsqueda por coincidencia de texto.
-- ============================================================================

create or replace function public.merkiai_fold(t text)
returns text
language sql
immutable
parallel safe
as $$
  select translate(lower(coalesce(t, '')), 'áàäâãéèëêíìïîóòöôõúùüûñç', 'aaaaaeeeeiiiiooooouuuunc');
$$;

alter table public.blog_posts add column if not exists search_tsv tsvector
  generated always as (
    setweight(to_tsvector('spanish', public.merkiai_fold(title)), 'A') ||
    setweight(to_tsvector('spanish', public.merkiai_fold(coalesce(excerpt, '') || ' ' || coalesce(seo_desc, ''))), 'B') ||
    setweight(to_tsvector('spanish', public.merkiai_fold(left(coalesce(content, ''), 20000))), 'C')
  ) stored;
create index if not exists blog_posts_search_tsv_idx on public.blog_posts using gin (search_tsv);

alter table public.collection_items add column if not exists search_tsv tsvector
  generated always as (
    setweight(to_tsvector('spanish', public.merkiai_fold(title)), 'A') ||
    setweight(to_tsvector('spanish', public.merkiai_fold(left(data::text, 20000))), 'C')
  ) stored;
create index if not exists collection_items_search_tsv_idx on public.collection_items using gin (search_tsv);

alter table public.products add column if not exists search_tsv tsvector
  generated always as (
    setweight(to_tsvector('spanish', public.merkiai_fold(name)), 'A') ||
    setweight(to_tsvector('spanish', public.merkiai_fold(left(coalesce(description, ''), 20000))), 'C')
  ) stored;
create index if not exists products_search_tsv_idx on public.products using gin (search_tsv);

-- Consulta segura: solo letras/números, cada término con prefijo y unidos con AND (máx. 8).
create or replace function public.merkiai_search_query(q text)
returns tsquery
language sql
immutable
parallel safe
as $$
  select case when count(*) = 0 then null
              else to_tsquery('spanish', string_agg(w || ':*', ' & ')) end
    from (
      select w from regexp_split_to_table(regexp_replace(public.merkiai_fold(q), '[^a-z0-9]+', ' ', 'g'), '\s+') as w
       where length(w) >= 2
       limit 8
    ) s;
$$;

create or replace function public.search_fulltext(p_q text, p_limit int default 30)
returns table (kind text, title text, slug text, collection_key text, excerpt text, rank real)
language sql
stable
security invoker
set search_path = public
as $$
  with q as (select public.merkiai_search_query(p_q) as tsq)
  select * from (
    select 'post'::text, b.title, b.slug, null::text, coalesce(b.excerpt, b.seo_desc), ts_rank(b.search_tsv, q.tsq)
      from public.blog_posts b, q where q.tsq is not null and b.published and b.search_tsv @@ q.tsq
    union all
    select 'record'::text, coalesce(c.title, c.slug), c.slug, c.collection_key, null::text, ts_rank(c.search_tsv, q.tsq)
      from public.collection_items c, q where q.tsq is not null and c.status = 'published' and c.search_tsv @@ q.tsq
    union all
    select 'product'::text, p.name, p.slug, null::text, p.description, ts_rank(p.search_tsv, q.tsq)
      from public.products p, q where q.tsq is not null and p.active and p.search_tsv @@ q.tsq
  ) r
  order by 6 desc
  limit greatest(1, least(coalesce(p_limit, 30), 100));
$$;

grant execute on function public.search_fulltext(text, int) to anon, authenticated, service_role;
