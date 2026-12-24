-- ============================================================================
-- e17/132 · E25 · HU-526 · Resumen de metas por correo.
--   * pos_operators.email: correo OPCIONAL del asesor para recibir su avance.
--     No viaja a la caja (la réplica no lo selecciona).
--   * pos_settings.goals_digest / goals_digest_sent_at: interruptor del resumen
--     (lunes = avance del mes; primera corrida del mes = cierre del anterior) y
--     marca de la última vez que se envió (evita duplicados del barrido diario).
-- Aditiva e idempotente. Requiere e17/110 (pos_operators) y e17/114 (pos_settings).
-- ============================================================================
alter table public.pos_operators add column if not exists email text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'pos_operators_email_check') then
    alter table public.pos_operators add constraint pos_operators_email_check
      check (email is null or (email = lower(email) and position('@' in email) > 1 and length(email) <= 200));
  end if;
end $$;

alter table public.pos_settings add column if not exists goals_digest boolean not null default false;
alter table public.pos_settings add column if not exists goals_digest_sent_at timestamptz;

create index if not exists pos_settings_goals_digest_idx on public.pos_settings (tenant_id) where goals_digest;

-- Rollback:
--   drop index if exists public.pos_settings_goals_digest_idx;
--   alter table public.pos_settings drop column if exists goals_digest_sent_at, drop column if exists goals_digest;
--   alter table public.pos_operators drop constraint if exists pos_operators_email_check, drop column if exists email;
