-- =============================================================================
-- E18 · HU-177 AC-2/AC-3/AC-4 — Movimiento atómico por (ítem, ubicación)
-- =============================================================================
-- `ledger_append(p_row, p_allow_negative)`: anexa UN movimiento al libro con
--   · candado transaccional por (tenant, ítem, ubicación) → dos salidas
--     concurrentes no pueden dejar el disponible negativo sin permiso (AC-4);
--   · idempotencia por op_key (reintentos devuelven el existente);
--   · control de disponible: una salida sin `p_allow_negative` que dejaría la
--     ubicación en negativo NO se anexa y devuelve status 'insufficient'.
-- SECURITY INVOKER: aplica la RLS del llamador (panel/máquina con is_admin).
-- Vista `stock_item_available_total`: disponible agregado por ítem (AC-3).
-- Aditiva e idempotente. Plano de TIENDA.
-- =============================================================================

create or replace function public.ledger_append(p_row jsonb, p_allow_negative boolean default true)
returns table (id bigint, status text, available_after numeric)
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_tenant   uuid    := (p_row->>'tenant_id')::uuid;
  v_item     bigint  := (p_row->>'stock_item_id')::bigint;
  v_loc      bigint  := nullif(p_row->>'location_id', '')::bigint;
  v_qty_base numeric := (p_row->>'qty_base')::numeric;
  v_op_key   text    := nullif(p_row->>'op_key', '');
  v_avail    numeric;
  v_id       bigint;
begin
  if v_tenant is null or v_item is null or v_qty_base is null then
    raise exception 'ledger_append: tenant_id, stock_item_id y qty_base son obligatorios';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_tenant::text || ':' || v_item::text || ':' || coalesce(v_loc::text, '-'), 0));

  if v_op_key is not null then
    select m.id into v_id from public.stock_movements m where m.tenant_id = v_tenant and m.op_key = v_op_key;
    if v_id is not null then
      select coalesce(sum(m.qty_base), 0) into v_avail from public.stock_movements m
       where m.tenant_id = v_tenant and m.stock_item_id = v_item and m.location_id is not distinct from v_loc;
      return query select v_id, 'deduped'::text, v_avail;
      return;
    end if;
  end if;

  select coalesce(sum(m.qty_base), 0) into v_avail from public.stock_movements m
   where m.tenant_id = v_tenant and m.stock_item_id = v_item and m.location_id is not distinct from v_loc;

  if v_qty_base < 0 and not p_allow_negative and v_avail + v_qty_base < 0 then
    return query select null::bigint, 'insufficient'::text, v_avail;
    return;
  end if;

  insert into public.stock_movements
    (tenant_id, stock_item_id, location_id, movement_type, direction, qty, uom_id, qty_base,
     reason, ref_type, ref_id, op_key, created_by, unit_cost)
  values
    (v_tenant, v_item, v_loc, p_row->>'movement_type', p_row->>'direction', (p_row->>'qty')::numeric,
     nullif(p_row->>'uom_id', '')::bigint, v_qty_base, p_row->>'reason', p_row->>'ref_type', p_row->>'ref_id',
     v_op_key, p_row->>'created_by', nullif(p_row->>'unit_cost', '')::numeric)
  returning stock_movements.id into v_id;

  return query select v_id, 'applied'::text, v_avail + v_qty_base;
end;
$$;

grant execute on function public.ledger_append(jsonb, boolean) to authenticated, service_role;

create or replace view public.stock_item_available_total as
  select tenant_id, stock_item_id, sum(qty_base) as available
    from public.stock_movements
   group by tenant_id, stock_item_id;

comment on function public.ledger_append(jsonb, boolean) is 'HU-177: anexa un movimiento con candado por (ítem, ubicación), idempotencia por op_key y control de negativo.';

-- Rollback:
--   drop view if exists public.stock_item_available_total;
--   drop function if exists public.ledger_append(jsonb, boolean);
