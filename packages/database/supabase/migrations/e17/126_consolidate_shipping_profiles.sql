-- ============================================================================
-- e17/126 · E12 · HU-191 · Una sola fuente de direcciones del comprador.
--   1. Copia cada `shipping_profiles` a `customer_addresses` del cliente con el
--      mismo correo en la misma tienda (sin duplicar si ya existe esa dirección),
--      como dirección por defecto si el cliente no tenía una. Los perfiles sin
--      cliente se omiten y se informan con NOTICE.
--   2. Deja a lo sumo UNA dirección por defecto por cliente (conserva la más
--      reciente) y lo garantiza con un índice único parcial.
--   3. Marca `shipping_profiles` como DEPRECADA (la app ya no la lee ni escribe);
--      el DROP queda para una migración posterior, cuando todos los ambientes
--      hayan corrido esta.
-- Aditiva e idempotente. Requiere e17/01 (tenant_id) y e17/79 (country).
-- ============================================================================

do $$
declare v_skipped int;
begin
  if to_regclass('public.shipping_profiles') is null then return; end if;

  insert into public.customer_addresses (tenant_id, customer_id, label, full_name, phone, address, city, department, postal_code, is_default)
  select sp.tenant_id, c.id, 'Principal',
         coalesce(nullif(trim(concat_ws(' ', sp.first_name, sp.last_name)), ''), nullif(trim(c.name), ''), 'Cliente'),
         sp.phone, trim(sp.address), trim(sp.city), sp.department, sp.postal_code,
         not exists (select 1 from public.customer_addresses d where d.customer_id = c.id and d.is_default)
    from public.shipping_profiles sp
    join public.customers c on c.tenant_id = sp.tenant_id and lower(c.email) = lower(sp.email)
   where coalesce(trim(sp.address), '') <> '' and coalesce(trim(sp.city), '') <> ''
     and not exists (
       select 1 from public.customer_addresses a
        where a.customer_id = c.id and lower(trim(a.address)) = lower(trim(sp.address)) and lower(trim(a.city)) = lower(trim(sp.city))
     );

  select count(*) into v_skipped
    from public.shipping_profiles sp
   where not exists (select 1 from public.customers c where c.tenant_id = sp.tenant_id and lower(c.email) = lower(sp.email))
      or coalesce(trim(sp.address), '') = '' or coalesce(trim(sp.city), '') = '';
  if v_skipped > 0 then
    raise notice 'HU-191: % perfil(es) de envío sin cliente o sin dirección completa no se copiaron', v_skipped;
  end if;
end $$;

-- Una sola dirección por defecto por cliente (se conserva la más reciente).
with ranked as (
  select id, row_number() over (partition by customer_id order by created_at desc, id desc) as rn
    from public.customer_addresses where is_default
)
update public.customer_addresses set is_default = false where id in (select id from ranked where rn > 1);

create unique index if not exists customer_addresses_one_default
  on public.customer_addresses (tenant_id, customer_id) where is_default;

do $$ begin
  if to_regclass('public.shipping_profiles') is not null then
    comment on table public.shipping_profiles is 'DEPRECADA (HU-191, e17/126): las direcciones viven en customer_addresses. No se lee ni se escribe; se eliminará en una migración posterior.';
  end if;
end $$;
