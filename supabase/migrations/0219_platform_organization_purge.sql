-- Platform Agent — ID-26: export a closed organization's data, and delete it
-- once nothing requires keeping it.
--
-- Until now a decommissioned organization (tenants.status = 'deprovisioned')
-- kept every row for ever, and there was no full export to hand back. This
-- migration adds, for the vendor console only (service role, never a customer
-- role, non-negotiable #3):
--
-- 1. organization_data_tables(): the tables that hold an organization's data
--    (every public table with a tenant_id column, read from the catalogue so
--    a new table is never missed), less the vendor's own records.
-- 2. export_organization_rows(): one page of one table for one organization,
--    as JSON, with stored secrets, ciphertext and key hashes left out (#10).
-- 3. organization_purge_plan(): the dry run. For each closed organization,
--    how many rows it holds and whether it may be deleted, and if not, why.
--    A deletion waits until the organization has been closed for 30 days,
--    its newest audit row is older than its audit retention (at least 365
--    days, DPDP Rule 8(3); migration 0143), it has no legal hold and no
--    billing invoice (financial records are kept), and none of its
--    environments is still open.
-- 4. organization_purge_requests and purge_organization(): a deletion is
--    asked for by one platform administrator and carried out only when a
--    second one approves (four-eyes, §18.4). The approval re-checks the plan.
--    The application keeps this switched off (ORGANIZATION_PURGE_ENABLED)
--    until the owner turns it on.
--
-- Why the plan checks audit age itself: deleting a tenants row cascades to
-- every table, and the append-only triggers on audit_logs, billing_invoices,
-- access_ledger_events and tenant_config_versions let rows go once their
-- organization is gone. A plain tenant delete would therefore skip the
-- 365-day rule; purge_organization() refuses unless the plan allows it.
-- identity_merges references tenants with NO ACTION, so it is cleared first.
--
-- Additive: one new table and four functions. Nothing is deleted by this
-- migration.

create table organization_purge_requests (
  id uuid primary key default gen_random_uuid(),
  -- No foreign key: this record outlives the organization it deletes.
  tenant_id uuid not null,
  tenant_slug text not null,
  tenant_name text not null,
  reason text not null check (char_length(reason) between 3 and 500),
  status text not null default 'requested' check (status in ('requested', 'completed', 'cancelled')),
  requested_by uuid not null,
  requested_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz,
  rows_deleted bigint,
  constraint organization_purge_requests_four_eyes check (status <> 'completed' or (decided_by is not null and decided_by <> requested_by))
);

create unique index organization_purge_requests_open_key on organization_purge_requests (tenant_id) where status = 'requested';
create index organization_purge_requests_status_idx on organization_purge_requests (status, requested_at desc);

-- Vendor-only: no client policy, only the service role reads or writes it.
alter table organization_purge_requests enable row level security;
revoke all on organization_purge_requests from anon, authenticated;

create or replace function organization_data_tables()
returns setof text
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select c.relname::text
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
  where c.relkind in ('r', 'p')
    -- The vendor's own records about the organization, not its data.
    and c.relname not in ('platform_audit_logs', 'billing_webhook_events', 'organization_purge_requests')
  order by 1;
$$;

create or replace function export_organization_rows(p_tenant uuid, p_table text, p_offset integer, p_limit integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  v_drop text[];
  v_rows jsonb;
begin
  if p_table is null or not exists (select 1 from organization_data_tables() t where t = p_table) then
    raise exception 'NOT_ORGANIZATION_TABLE' using errcode = '22023';
  end if;
  if p_limit is null or p_limit not between 1 and 1000 or p_offset is null or p_offset < 0 then
    raise exception 'INVALID_PAGE' using errcode = '22023';
  end if;
  select coalesce(array_agg(attname::text), '{}') into v_drop
  from pg_attribute
  where attrelid = format('public.%I', p_table)::regclass and attnum > 0 and not attisdropped
    and attname ~* '(^encrypted_|_enc$|ciphertext|password|secret|^token_hash$|^key_hash$)';
  -- ctid order is stable for a closed organization, whose rows no longer change.
  execute format(
    'select coalesce(jsonb_agg(to_jsonb(t) - $2), ''[]''::jsonb) from (select * from public.%I where tenant_id = $1 order by ctid offset $3 limit $4) t',
    p_table)
  into v_rows using p_tenant, v_drop, p_offset, p_limit;
  return v_rows;
end;
$$;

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
         greatest(b.closed_since + interval '30 days', coalesce(b.newest_audit_at + make_interval(days => b.retention), '-infinity'::timestamptz)),
         case
           when b.holds > 0 then 'LEGAL_HOLD'
           when b.invoices > 0 then 'BILLING_INVOICES_KEPT'
           when b.open_envs > 0 then 'ENVIRONMENT_STILL_OPEN'
           when b.newest_audit_at is not null and b.newest_audit_at + make_interval(days => b.retention) > now() then 'AUDIT_RETENTION'
           when b.closed_since + interval '30 days' > now() then 'RECENTLY_CLOSED'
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

revoke execute on function organization_data_tables() from public, anon, authenticated;
revoke execute on function export_organization_rows(uuid, text, integer, integer) from public, anon, authenticated;
revoke execute on function organization_purge_plan(uuid) from public, anon, authenticated;
revoke execute on function purge_organization(uuid, uuid) from public, anon, authenticated;
grant execute on function organization_data_tables() to service_role;
grant execute on function export_organization_rows(uuid, text, integer, integer) to service_role;
grant execute on function organization_purge_plan(uuid) to service_role;
grant execute on function purge_organization(uuid, uuid) to service_role;
