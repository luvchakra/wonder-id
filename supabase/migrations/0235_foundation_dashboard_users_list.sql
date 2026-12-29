-- Foundation — a paged users list for the WonderApps portal (owner request,
-- 29 Dec 2026 IST, via the WonderApps project: a list of users with all the
-- possible metadata of those users, on the private dashboard).
--
-- wonderapps_dashboard.users_list: one row per sign-in account (auth.users)
-- that the portal counts. Left out by the same rule as every other portal
-- number (wonderapps_dashboard.left_out, 0232): test, demo, automation,
-- platform-administrator, deleted and our own accounts. People and
-- identities an organization manages inside WonderID (public.identities,
-- accounts, agents) are never sign-in accounts, so they are not here.
--
-- Columns: id, name, email, joined_at, last_seen_at (last session activity,
-- else last sign-in), sign_in_method, source (as new_members_by_source),
-- plan, status, details (a flat object of short labels and simple values).
-- The "main" organization is the person's first active membership in an
-- organization that counts, else their first membership of any kind.
--
-- Never in it: passwords, hashes, tokens, codes, links, card or bank data,
-- IP addresses or devices (auth.sessions is read only for times), and
-- nothing a person wrote or keeps in the app: only counts.
--
-- A plain (definer) view owned by postgres: the portal role holds SELECT on
-- the view, never on a table behind it. The schema is not exposed by the
-- API (0229). Only additions: nothing existing is changed or dropped.

create view wonderapps_dashboard.users_list as
with counted as (
  select u.*
  from auth.users u
  where not exists (select 1 from wonderapps_dashboard.left_out o where o.id = u.id::text)
),
made as (
  select created_by as user_id, 'agents added' as label, count(*) as n from public.agents where created_by is not null group by 1
  union all
  select created_by, 'applications added', count(*) from public.applications where created_by is not null group by 1
  union all
  select created_by, 'connections added', count(*) from public.integrations where created_by is not null group by 1
  union all
  select requested_by, 'access requests made', count(*) from public.access_requests where requested_by is not null group by 1
  union all
  select created_by, 'reviews started', count(*) from public.certification_campaigns where created_by is not null group by 1
  union all
  select created_by, 'reports made', count(*) from public.reports where created_by is not null group by 1
),
made_by_user as (
  select user_id, jsonb_object_agg(label, n) as counts from made group by 1
)
select u.id::text as id,
       coalesce(nullif(p.display_name, ''), nullif(u.raw_user_meta_data ->> 'full_name', ''), nullif(u.raw_user_meta_data ->> 'name', '')) as name,
       u.email::text as email,
       u.created_at as joined_at,
       greatest(ses.last_active, u.last_sign_in_at) as last_seen_at,
       case when u.is_sso_user then 'sso'
            else case u.raw_app_meta_data ->> 'provider'
                   when 'azure' then 'microsoft'
                   when 'linkedin_oidc' then 'linkedin'
                   else u.raw_app_meta_data ->> 'provider'
                 end
       end as sign_in_method,
       coalesce(s.source, 'unknown') as source,
       sub.plan,
       case when u.banned_until > now() then 'blocked'
            when u.email_confirmed_at is null then 'unconfirmed'
            when mm.status is null then 'no organization'
            else mm.status
       end as status,
       jsonb_strip_nulls(jsonb_build_object(
         'organization', t.name,
         'role', roles.names,
         'organizations', coalesce(orgs.n, 0),
         'members in organization', members.n,
         'country', coalesce(op.country, bp.country),
         'industry', op.industry,
         'plan status', sub.status,
         'email confirmed', u.email_confirmed_at is not null,
         'onboarding finished', coalesce(mm.status = 'active', false),
         'sign-in methods', idn.providers,
         'sessions', coalesce(ses.n, 0),
         'invited', u.invited_at is not null or mm.invited_at is not null,
         'email alerts turned off', coalesce(np.off, 0)
       )) || coalesce(mbu.counts, '{}'::jsonb) as details
from counted u
left join public.users p on p.id = u.id
left join public.member_sources s on s.user_id = u.id
left join lateral (
  select m.tenant_id, m.status, m.invited_at
  from public.tenant_memberships m
  where m.user_id = u.id
  order by (exists (select 1 from wonderapps_dashboard.left_out o where o.id = m.tenant_id::text)), (m.status = 'active') desc, m.created_at
  limit 1
) mm on true
left join public.tenants t on t.id = mm.tenant_id
left join public.platform_organization_profiles op on op.tenant_id = mm.tenant_id
left join public.billing_profiles bp on bp.tenant_id = mm.tenant_id
left join lateral (
  select x.plan, x.status from public.subscriptions x where x.tenant_id = mm.tenant_id order by x.started_at desc limit 1
) sub on true
left join lateral (
  select string_agg(distinct coalesce(nullif(r.display_name, ''), r.name), ', ') as names
  from public.user_roles ur join public.roles r on r.id = ur.role_id
  where ur.user_id = u.id and ur.tenant_id = mm.tenant_id
) roles on true
left join lateral (
  select count(*) as n from public.tenant_memberships m where m.user_id = u.id and m.status = 'active'
) orgs on true
left join lateral (
  select count(*) as n from public.tenant_memberships m where m.tenant_id = mm.tenant_id and m.status = 'active'
) members on mm.tenant_id is not null
left join lateral (
  select count(*) as n,
         max(greatest(x.updated_at, x.refreshed_at at time zone 'UTC')) as last_active
  from auth.sessions x where x.user_id = u.id
) ses on true
left join lateral (
  select string_agg(distinct case i.provider when 'azure' then 'microsoft' when 'linkedin_oidc' then 'linkedin' else i.provider end, ', ') as providers
  from auth.identities i where i.user_id = u.id
) idn on true
left join lateral (
  select count(*) as off from public.notification_preferences n where n.user_id = u.id and not n.email_enabled
) np on true
left join made_by_user mbu on mbu.user_id = u.id;

revoke all on wonderapps_dashboard.users_list from public, anon, authenticated, service_role;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'wonderapps_dashboard') then
    execute 'grant select on wonderapps_dashboard.users_list to wonderapps_dashboard';
  end if;
end;
$$;
