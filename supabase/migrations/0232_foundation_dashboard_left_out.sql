-- Foundation — keep our own and test accounts out of every WonderApps
-- portal number (owner request, 28 Dec 2026 IST, via the WonderApps
-- project: "there is lot of data analysis in various sections, ensure it
-- never includes any data related to test accounts or accounts that i am
-- using for development"). Shared guide: WonderApps
-- test-accounts/READ-FIRST.md, sections 1 and 2.
--
-- What this adds (additions only; nothing is dropped, no data changes):
-- - wonderapps_dashboard.own_addresses: LIKE patterns for the owner's own
--   addresses. Empty here: patterns are typed straight into the live
--   database and never appear in this repository. No grant to anyone.
-- - wonderapps_dashboard.left_out (id text, kind text): every person,
--   membership row and organization the portal must never count. The
--   shared WonderApps script (leave-out-own-accounts.sql) then narrows the
--   portal role's `wonderapps_dashboard_read` policies to rows that belong
--   to nobody in this view. The view itself is granted by that script.
-- - new_members_by_source now uses left_out, so both follow one rule.
--
-- Who is left out
-- A person (auth.users id, which is also public.users id) when any of:
--   deleted or anonymous; an address on example.com/.org/.net or ending in
--   .example/.test/.invalid/.localhost (erased accounts become
--   @erased.invalid; automation accounts @automation.invalid); an address
--   matching own_addresses, in lower case, with or without its "+tag";
--   a platform administrator; an automation account; listed in
--   excluded_accounts; or every organization they belong to is the demo,
--   a sandbox or a test fixture organization.
-- An organization when it is the demo, a sandbox or a test fixture, is
-- listed in excluded_accounts, or has no active member who counts. A test
-- organization with one real customer in it still counts (the policies
-- still hide our people's own rows in it, by created_by/actor_id/user_id).
-- A membership row when its person or its organization is left out.

create table wonderapps_dashboard.own_addresses (
  pattern text primary key check (pattern = lower(pattern) and pattern like '%@%'),
  added_at timestamptz not null default now()
);
alter table wonderapps_dashboard.own_addresses enable row level security;
revoke all on wonderapps_dashboard.own_addresses from public, anon, authenticated;

create view wonderapps_dashboard.left_out as
with test_org as (
  select t.id
  from public.tenants t
  left join public.platform_tenants pt on pt.tenant_id = t.id
  where t.slug = 'northwind-financial'
     or t.slug ~ '^(e2e-|fixture-)'
     or coalesce(pt.environment, 'production') = 'sandbox'
),
person as (
  select u.id
  from auth.users u
  left join public.users p on p.id = u.id
  where u.deleted_at is not null
     or coalesce(u.is_anonymous, false)
     or coalesce(u.email, '') ~* '(@example\.(com|org|net)|\.(example|test|invalid|localhost))$'
     or coalesce(p.email, '') ~* '(@example\.(com|org|net)|\.(example|test|invalid|localhost))$'
     or exists (
       select 1 from wonderapps_dashboard.own_addresses o, unnest(array[lower(u.email), lower(p.email)]) e(addr)
       where e.addr like o.pattern
          or regexp_replace(e.addr, '\+[^@]*@', '@') like o.pattern
     )
     or exists (select 1 from public.platform_admins a where a.user_id = u.id)
     or exists (select 1 from public.tenant_memberships m where m.user_id = u.id and m.account_type = 'automation')
     or exists (select 1 from wonderapps_dashboard.excluded_accounts x where x.account_id = u.id::text)
     or (
       exists (select 1 from public.tenant_memberships m where m.user_id = u.id)
       and not exists (
         select 1 from public.tenant_memberships m
         where m.user_id = u.id and m.tenant_id not in (select id from test_org)
       )
     )
  union
  -- A profile with no sign-in account behind it is nobody who counts.
  select p.id from public.users p where not exists (select 1 from auth.users u where u.id = p.id)
),
org as (
  select t.id
  from public.tenants t
  where t.id in (select id from test_org)
     or exists (select 1 from wonderapps_dashboard.excluded_accounts x where x.account_id = t.id::text)
     or not exists (
       select 1 from public.tenant_memberships m
       where m.tenant_id = t.id and m.status = 'active' and m.user_id not in (select id from person)
     )
)
select id::text as id, 'person'::text as kind from person
union all
select m.id::text, 'member' from public.tenant_memberships m
where m.user_id in (select id from person) or m.tenant_id in (select id from org)
union all
select id::text, 'tenant' from org;

revoke all on wonderapps_dashboard.left_out from public, anon, authenticated;

-- Same columns as 0229; the filter is now left_out, plus a usable account.
create or replace view wonderapps_dashboard.new_members_by_source as
select (u.email_confirmed_at at time zone 'Asia/Kolkata')::date as day,
       coalesce(s.source, 'unknown') as source,
       coalesce(s.medium, '') as medium,
       coalesce(s.campaign, '') as campaign,
       coalesce(s.landing, '') as landing,
       count(*)::integer as members
from auth.users u
left join public.member_sources s on s.user_id = u.id
where u.email_confirmed_at is not null
  and not exists (select 1 from wonderapps_dashboard.left_out o where o.id = u.id::text)
group by 1, 2, 3, 4, 5;

revoke all on wonderapps_dashboard.new_members_by_source from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'wonderapps_dashboard') then
    execute 'grant select on wonderapps_dashboard.new_members_by_source to wonderapps_dashboard';
  end if;
end;
$$;

-- Once the shared script narrows a `wonderapps_dashboard_read` policy from
-- `true`, Postgres also evaluates the table's other SELECT policies for the
-- portal's role, and those call current_tenant_ids(). Without EXECUTE every
-- portal query on 24 of the 27 tables would fail. For this role the
-- function returns no rows (it has no signed-in user), so this grant shows
-- it nothing more.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'wonderapps_dashboard') then
    execute 'grant execute on function public.current_tenant_ids() to wonderapps_dashboard';
  end if;
end;
$$;
