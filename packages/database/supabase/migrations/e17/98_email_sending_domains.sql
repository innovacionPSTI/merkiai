-- E17 · HU-175 — Dominio de envío de correo por tienda (gestionado por la plataforma).
--
-- La tienda registra su dominio (p. ej. mitienda.com); la plataforma lo da de alta
-- en su proveedor de correo (Resend Domains) y devuelve los registros DNS (SPF,
-- DKIM, return-path; DMARC recomendado). Cuando el proveedor lo verifica, los
-- correos de la tienda salen como <from_local>@<dominio>; si no, salen con el
-- remitente de la plataforma. Una tienda = un dominio; un dominio no se repite
-- entre tiendas (índice único global + el proveedor rechaza duplicados).
-- Idempotente.

create table if not exists public.email_sending_domains (
  tenant_id          uuid primary key,
  domain             text not null,
  from_local         text not null default 'pedidos',
  provider           text not null default 'resend',
  provider_domain_id text,
  status             text not null default 'pending'
                     check (status in ('pending','verifying','verified','failed')),
  records            jsonb not null default '[]'::jsonb,
  last_error         text,
  verified_at        timestamptz,
  last_checked_at    timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint email_sending_domains_domain_chk check (domain = lower(domain) and domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
  constraint email_sending_domains_local_chk check (from_local ~ '^[a-z0-9][a-z0-9._+-]{0,63}$')
);

-- AC-5 · unicidad entre tiendas (de la celda).
create unique index if not exists email_sending_domains_domain_uidx on public.email_sending_domains (domain);

alter table public.email_sending_domains enable row level security;
drop policy if exists email_sending_domains_admin_all on public.email_sending_domains;
create policy email_sending_domains_admin_all on public.email_sending_domains for all to authenticated
  using (tenant_id = (auth.jwt()->>'tenant_id')::uuid and coalesce((auth.jwt()->>'is_admin')::boolean, false))
  with check (tenant_id = (auth.jwt()->>'tenant_id')::uuid and coalesce((auth.jwt()->>'is_admin')::boolean, false));

-- Rollback: drop table if exists public.email_sending_domains;
