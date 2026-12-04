-- E16 · HU-135/HU-474 — Cupo mensual de generaciones de IA por tienda.
--
-- `ai_usage_reserve(task, limit)` reserva UNA generación de forma atómica: suma 1
-- solo si no se alcanzó el límite del plan (`ai_generations_month`); devuelve
-- false si no hay cupo. `ai_usage_add_tokens` suma tokens (costo). Mes = UTC.
-- Idempotente.

create table if not exists public.ai_usage (
  tenant_id     uuid    not null,
  month         date    not null,
  generations   integer not null default 0,
  input_tokens  bigint  not null default 0,
  output_tokens bigint  not null default 0,
  by_task       jsonb   not null default '{}'::jsonb,
  updated_at    timestamptz not null default now(),
  primary key (tenant_id, month)
);

alter table public.ai_usage enable row level security;
drop policy if exists ai_usage_admin_read on public.ai_usage;
create policy ai_usage_admin_read on public.ai_usage for select to authenticated
  using (tenant_id = (auth.jwt()->>'tenant_id')::uuid and coalesce((auth.jwt()->>'is_admin')::boolean, false));

-- Escritura solo por las funciones (security definer acotadas al tenant del JWT).
create or replace function public.ai_usage_reserve(p_task text, p_limit integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid := nullif(auth.jwt()->>'tenant_id', '')::uuid;
  v_month  date := date_trunc('month', timezone('utc', now()))::date;
  v_rows   integer;
begin
  if v_tenant is null or not coalesce((auth.jwt()->>'is_admin')::boolean, false) then
    raise exception 'ai_usage_reserve: solo el servidor de la tienda puede reservar cupo';
  end if;
  insert into public.ai_usage as u (tenant_id, month, generations, by_task)
  values (v_tenant, v_month, 1, jsonb_build_object(p_task, 1))
  on conflict (tenant_id, month) do update
    set generations = u.generations + 1,
        by_task = jsonb_set(u.by_task, array[p_task], to_jsonb(coalesce((u.by_task->>p_task)::int, 0) + 1)),
        updated_at = now()
    where p_limit is null or u.generations < p_limit;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    return false;
  end if;
  -- Primer registro del mes con límite 0.
  if p_limit is not null and p_limit <= 0 then
    update public.ai_usage set generations = generations - 1 where tenant_id = v_tenant and month = v_month;
    return false;
  end if;
  return true;
end $$;

create or replace function public.ai_usage_add_tokens(p_input bigint, p_output bigint)
returns void
language sql
security definer
set search_path = public
as $$
  update public.ai_usage
     set input_tokens = input_tokens + greatest(p_input, 0),
         output_tokens = output_tokens + greatest(p_output, 0),
         updated_at = now()
   where tenant_id = nullif(auth.jwt()->>'tenant_id', '')::uuid
     and coalesce((auth.jwt()->>'is_admin')::boolean, false)
     and month = date_trunc('month', timezone('utc', now()))::date;
$$;

revoke all on function public.ai_usage_reserve(text, integer) from public;
revoke all on function public.ai_usage_add_tokens(bigint, bigint) from public;
grant execute on function public.ai_usage_reserve(text, integer) to authenticated;
grant execute on function public.ai_usage_add_tokens(bigint, bigint) to authenticated;

-- Rollback:
--   drop function if exists public.ai_usage_add_tokens(bigint, bigint);
--   drop function if exists public.ai_usage_reserve(text, integer);
--   drop table if exists public.ai_usage;
