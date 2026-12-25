-- Platform Agent — ID-26 follow-up (owner decision, 2026-12-25: "Keep a
-- configuration in the platform admin console where I will be configuring
-- the timeline later on").
--
-- One vendor setting, set under Platform admin › Global Configuration:
--   grace_days: how many days after an organization is closed its data may
--               be deleted. Null until the owner sets it, and while null no
--               organization is deletable (blocker TIMELINE_NOT_SET); the
--               dry run shows no date.
--   enabled:    deleting on or off. Off until the owner turns it on;
--               purge_organization() now refuses while it is off, so the
--               switch is enforced in the database, not only in the app.
-- The audit retention floor (at least 365 days), legal holds, invoices and
-- open environments still apply whatever the timeline. Replaces the fixed
-- 30 days of migration 0219 and its ORGANIZATION_PURGE_ENABLED variable.
--
-- Vendor-only (no tenant_id, no client policy), like platform_smtp_settings
-- (0218). Changes are audited by the application (platform.organization_
-- purge_settings_updated, from and to). Additive: one table, two functions
-- replaced with the same signatures. Nothing is deleted.

create table platform_organization_purge_settings (
  id boolean primary key default true check (id),
  grace_days integer check (grace_days is null or grace_days between 1 and 3650),
  enabled boolean not null default false,
  constraint platform_organization_purge_settings_enabled_needs_timeline check (not enabled or grace_days is not null),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

insert into platform_organization_purge_settings (id) values (true);

alter table platform_organization_purge_settings enable row level security;
revoke all on platform_organization_purge_settings from anon, authenticated;

create or replace function organization_purge_plan(p_tenant uuid default null)
returns table (
  tenant_id uuid,
  slug text,
  name text,
  closed_since timestamptz,
  data_rows bigint,
  audit_rows bigint,
  newest_audit_at timestamptz,
  audit_retention_days integer,
  legal_holds integer,
  invoices integer,
  open_environments integer,
  deletable_from timestamptz,
  blocker text
)
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  v_ids uuid[];
  v_table text;
  v_counts jsonb := '{}'::jsonb;
  r record;
  v_grace integer := (select grace_days from platform_organization_purge_settings where id);
begin
  select coalesce(array_agg(t.id), '{}') into v_ids
  from tenants t where t.status = 'deprovisioned' and (p_tenant is null or t.id = p_tenant);
  if cardinality(v_ids) = 0 then
    return;
  end if;

  for v_table in select organization_data_tables() loop
    for r in execute format('select tenant_id::text as id, count(*) as n from public.%I where tenant_id = any($1) group by 1', v_table) using v_ids loop
      v_counts := jsonb_set(v_counts, array[r.id], to_jsonb(coalesce((v_counts ->> r.id)::bigint, 0) + r.n));
    end loop;
  end loop;

  return query
  with base as (
    select t.id, t.slug, t.name, t.updated_at as closed_since,
           coalesce((v_counts ->> t.id::text)::bigint, 0) as data_rows,
           (select count(*) from audit_logs a where a.tenant_id = t.id) as audit_rows,
           (select max(a.created_at) from audit_logs a where a.tenant_id = t.id) as newest_audit_at,
           greatest(365, coalesce((select s.audit_retention_days from subscriptions s where s.tenant_id = t.id), 365)) as retention,
           (select count(*)::int from privacy_legal_holds h where h.tenant_id = t.id and h.released_at is null) as holds,
           (select count(*)::int from billing_invoices b where b.tenant_id = t.id) as invoices,
           (select count(*)::int from platform_tenants p join tenants e on e.id = p.tenant_id
             where p.parent_tenant_id = t.id and e.status <> 'deprovisioned') as open_envs
    from tenants t
    where t.id = any(v_ids)
  )
  select b.id, b.slug, b.name, b.closed_since, b.data_rows, b.audit_rows, b.newest_audit_at, b.retention,
         b.holds, b.invoices, b.open_envs,
         -- No date until the timeline is set (greatest() would skip a null and show the audit date alone).
         case when v_grace is not null then
           greatest(b.closed_since + make_interval(days => v_grace), coalesce(b.newest_audit_at + make_interval(days => b.retention), '-infinity'::timestamptz))
         end,
         case
           when b.holds > 0 then 'LEGAL_HOLD'
           when b.invoices > 0 then 'BILLING_INVOICES_KEPT'
           when b.open_envs > 0 then 'ENVIRONMENT_STILL_OPEN'
           when v_grace is null then 'TIMELINE_NOT_SET'
           when b.newest_audit_at is not null and b.newest_audit_at + make_interval(days => b.retention) > now() then 'AUDIT_RETENTION'
           when b.closed_since + make_interval(days => v_grace) > now() then 'RECENTLY_CLOSED'
         end
  from base b
  order by b.closed_since;
end;
$$;

create or replace function purge_organization(p_request uuid, p_approver uuid)
returns bigint
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_req organization_purge_requests;
  v_plan record;
begin
  select * into v_req from organization_purge_requests where id = p_request for update;
  if not found or v_req.status <> 'requested' then
    raise exception 'PURGE_REQUEST_NOT_OPEN' using errcode = '22023';
  end if;
  if p_approver is null or p_approver = v_req.requested_by then
    raise exception 'FOUR_EYES: a second platform administrator must approve' using errcode = '42501';
  end if;
  if not coalesce((select enabled from platform_organization_purge_settings where id), false) then
    raise exception 'PURGE_DISABLED: deleting organization data is switched off' using errcode = '42501';
  end if;
  if not exists (select 1 from platform_admins where user_id = p_approver) then
    raise exception 'NOT_PLATFORM_ADMIN' using errcode = '42501';
  end if;

  perform 1 from tenants where id = v_req.tenant_id for update;
  select * into v_plan from organization_purge_plan(v_req.tenant_id);
  if v_plan.tenant_id is null then
    raise exception 'NOT_CLOSED: only a decommissioned organization can be deleted' using errcode = '22023';
  end if;
  if v_plan.blocker is not null then
    raise exception 'NOT_DELETABLE: %', v_plan.blocker using errcode = '22023';
  end if;

  delete from identity_merges where tenant_id = v_req.tenant_id;
  delete from tenants where id = v_req.tenant_id;

  update organization_purge_requests
  set status = 'completed', decided_by = p_approver, decided_at = now(), rows_deleted = v_plan.data_rows
  where id = p_request;

  -- tenant_id is null: the organization is gone (its earlier vendor audit rows were set null too).
  insert into platform_audit_logs (actor_id, tenant_id, action, old_value, new_value, result)
  values (p_approver, null, 'platform.organization_purged',
          jsonb_build_object('tenantId', v_req.tenant_id, 'slug', v_req.tenant_slug, 'auditRows', v_plan.audit_rows),
          jsonb_build_object('requestId', p_request, 'requestedBy', v_req.requested_by, 'rowsDeleted', v_plan.data_rows),
          'success');
  return v_plan.data_rows;
end;
$$;

