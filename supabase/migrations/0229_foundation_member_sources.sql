-- Foundation — where new members come from (ID-55, owner request
-- 2026-12-27 IST: "if new users join the apps, keep track of the source
-- from where they are coming, include in data and analysis of marketing
-- module in WonderApps"). Shared spec: WonderApps
-- marketing/member-source-spec.md, version 1.
--
-- member_sources: one row per sign-in account, written once by the
-- service (lib/auth/memberSource.ts) and never changed. It is WonderID's
-- own record about the person who signed up, not an organization's data,
-- so it has no tenant_id (like `users`). No client policy and no client
-- grant: only the service role reads or writes it. It holds no IP
-- address, device, full referrer, search words or advertising id.
-- Deleted with the account (lib/auth/accountDeletion.ts and the privacy
-- erasure of a global account delete the row; the foreign key cascades
-- for a hard delete).
--
-- wonderapps_dashboard.new_members_by_source (spec v1.3): the totals the WonderApps
-- portal reads, and the only thing its read-only role may read here. A
-- plain (definer) view: the role holds SELECT on the view, never on the
-- table. The schema is not one PostgREST exposes, and anon and
-- authenticated get nothing on it. Only additions: nothing existing is
-- changed or dropped.

create table member_sources (
  user_id uuid primary key references auth.users(id) on delete cascade,
  source text not null check (source in ('google', 'search', 'ai', 'youtube', 'instagram', 'facebook', 'linkedin', 'whatsapp', 'x', 'reddit', 'email', 'wonderapps', 'share', 'other', 'direct')),
  medium text not null default '' check (medium ~ '^[a-z0-9-]{0,40}$'),
  campaign text not null default '' check (campaign ~ '^[a-z0-9-]{0,40}$'),
  landing text not null default '' check (landing ~ '^(/[a-z0-9-]*|other)?$' and length(landing) <= 40),
  created_at timestamptz not null default now()
);

alter table member_sources enable row level security;
revoke all on member_sources from public, anon, authenticated;

-- Written once: a second write for the same account is ignored by the
-- service (on conflict do nothing); the database refuses any change.
create or replace function member_sources_write_once() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'member_sources rows are written once and never changed' using errcode = '42501';
end;
$$;
revoke execute on function member_sources_write_once() from public, anon, authenticated;

create trigger member_sources_write_once before update on member_sources
  for each row execute function member_sources_write_once();

create schema if not exists wonderapps_dashboard;
revoke all on schema wonderapps_dashboard from public, anon, authenticated;

-- Accounts the portal is told to leave out (spec v1.3): an account id,
-- never an email. Written by hand or by the service; the portal's role
-- cannot read it (the filter stays inside the view).
create table wonderapps_dashboard.excluded_accounts (
  account_id text primary key,
  note text,
  added_at timestamptz not null default now()
);
alter table wonderapps_dashboard.excluded_accounts enable row level security;
revoke all on wonderapps_dashboard.excluded_accounts from public, anon, authenticated;

-- Who counts (spec v1.3): one person with a usable account (a confirmed
-- address; a Google or other social sign-in arrives confirmed), once, on
-- the day it became usable, India time. Left out: platform administrators;
-- example.com/.org/.net and .example/.test/.invalid/.localhost addresses
-- (test accounts, and erased ones become @erased.invalid); people whose
-- every organization is the demo, a sandbox or a test organization;
-- automation accounts; deleted or anonymous accounts; and
-- excluded_accounts. No record (joined before this, or the record failed)
-- is `unknown`.
create view wonderapps_dashboard.new_members_by_source as
select (u.email_confirmed_at at time zone 'Asia/Kolkata')::date as day,
       coalesce(s.source, 'unknown') as source,
       coalesce(s.medium, '') as medium,
       coalesce(s.campaign, '') as campaign,
       coalesce(s.landing, '') as landing,
       count(*)::integer as members
from auth.users u
left join public.member_sources s on s.user_id = u.id
where u.deleted_at is null
  and not coalesce(u.is_anonymous, false)
  and u.email_confirmed_at is not null
  and coalesce(u.email, '') !~* '(@example\.(com|org|net)|\.(example|test|invalid|localhost))$'
  and not exists (select 1 from public.users p where p.id = u.id and p.email ~* '(@example\.(com|org|net)|\.(example|test|invalid|localhost))$')
  and not exists (select 1 from public.platform_admins a where a.user_id = u.id)
  and not exists (select 1 from public.tenant_memberships m where m.user_id = u.id and m.account_type = 'automation')
  and not exists (select 1 from wonderapps_dashboard.excluded_accounts x where x.account_id = u.id::text)
  -- Only in the demo, sandbox or test organizations: has memberships, and none elsewhere.
  and not (
    exists (select 1 from public.tenant_memberships m where m.user_id = u.id)
    and not exists (
      select 1 from public.tenant_memberships m
      join public.tenants t on t.id = m.tenant_id
      left join public.platform_tenants pt on pt.tenant_id = t.id
      where m.user_id = u.id
        and t.slug <> 'northwind-financial'
        and t.slug !~ '^(e2e-|fixture-)'
        and coalesce(pt.environment, 'production') <> 'sandbox'
    )
  )
group by 1, 2, 3, 4, 5;

revoke all on wonderapps_dashboard.new_members_by_source from public, anon, authenticated;

-- The portal's role is created outside this repository (0155). Where it
-- exists, it may use the schema and read the view; nothing else.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'wonderapps_dashboard') then
    execute 'grant usage on schema wonderapps_dashboard to wonderapps_dashboard';
    execute 'grant select on wonderapps_dashboard.new_members_by_source to wonderapps_dashboard';
  end if;
end;
$$;
