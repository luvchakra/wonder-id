-- Platform Agent — ID-26 follow-up (owner decision, 2026-12-25: test
-- organizations skip the one-year audit record rule; "yes").
--
-- A test organization (slug e2e- or fixture-, or members who are all test
-- accounts at e2e.wonderagent.test or example.test: the same rule as the
-- console's testTenantIds()) is no longer held by AUDIT_RETENTION, so its
-- audit rows go with it once the deletion timeline has passed. Real
-- organizations keep the rule (at least 365 days, DPDP Rule 8(3)), and an
-- organization with no members is not treated as a test one. Legal holds,
-- invoices, open environments, the timeline and the on/off switch still
-- apply to every organization; deletion stays off until the owner sets it.
--
-- organization_purge_plan() gains a test_organization column, so it is
-- dropped and recreated (same arguments); purge_organization() reads it by
-- column name and is unchanged. Nothing is deleted by this migration.

drop function organization_purge_plan(uuid);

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
  test_organization boolean,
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
             where p.parent_tenant_id = t.id and e.status <> 'deprovisioned') as open_envs,
           -- Same rule as the console's testTenantIds(): a test slug, or members who are all test accounts.
           (t.slug ~ '^(e2e-|fixture-)'
            or (exists (select 1 from tenant_memberships m where m.tenant_id = t.id)
                and not exists (select 1 from tenant_memberships m join users u on u.id = m.user_id
                                where m.tenant_id = t.id and coalesce(u.email, '') !~* '@(e2e\.wonderagent\.test|example\.test)$'))) as is_test
    from tenants t
    where t.id = any(v_ids)
  )
  select b.id, b.slug, b.name, b.closed_since, b.data_rows, b.audit_rows, b.newest_audit_at, b.retention,
         b.holds, b.invoices, b.open_envs, b.is_test,
         -- No date until the timeline is set (greatest() would skip a null and show the audit date alone).
         case when v_grace is not null then
           greatest(b.closed_since + make_interval(days => v_grace),
                    case when b.is_test then '-infinity'::timestamptz else coalesce(b.newest_audit_at + make_interval(days => b.retention), '-infinity'::timestamptz) end)
         end,
         case
           when b.holds > 0 then 'LEGAL_HOLD'
           when b.invoices > 0 then 'BILLING_INVOICES_KEPT'
           when b.open_envs > 0 then 'ENVIRONMENT_STILL_OPEN'
           when v_grace is null then 'TIMELINE_NOT_SET'
           when not b.is_test and b.newest_audit_at is not null and b.newest_audit_at + make_interval(days => b.retention) > now() then 'AUDIT_RETENTION'
           when b.closed_since + make_interval(days => v_grace) > now() then 'RECENTLY_CLOSED'
         end
  from base b
  order by b.closed_since;
end;
$$;


revoke execute on function organization_purge_plan(uuid) from public, anon, authenticated;
grant execute on function organization_purge_plan(uuid) to service_role;
