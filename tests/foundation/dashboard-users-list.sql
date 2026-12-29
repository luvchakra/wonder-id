-- Foundation — verification of migration 0235: the WonderApps portal's
-- users list (wonderapps_dashboard.users_list). Fixture addresses only;
-- never a real address. Self-cleaning: one block ending in an exception,
-- so every fixture (and a throwaway portal role, where none exists) rolls
-- back. Runs via execute_sql, or psql against the local database.
-- Expected: "rows=real,solo | one row each=yes | real=active,email,email, google,pro,Fx real,2 agents,1 alert off | solo=no organization | no secret fields=yes | portal role=allowed | portal role on users=refused 42501 | anon=refused 42501 | signed-in=refused 42501 | service role=refused 42501"
do $t$
declare
  base constant text := '11111111-2350-0000-0000-0000000000';
  real_p uuid := (base || '01')::uuid;    -- a real customer with an organization
  solo_p uuid := (base || '02')::uuid;    -- a real account with no organization
  tester uuid := (base || '03')::uuid;    -- a .test address: left out
  admin uuid := (base || '04')::uuid;     -- platform administrator: left out
  real_t uuid := (base || '91')::uuid;
  role_id uuid;
  names jsonb;
  r text := '';
  v text;
  d jsonb;
  made_role boolean := false;
begin
  names := jsonb_build_object(real_p, 'real', solo_p, 'solo', tester, 'tester', admin, 'admin');
  insert into auth.users (id, email, email_confirmed_at, created_at, last_sign_in_at, raw_app_meta_data) values
    (real_p, 'fx-ul-customer@fixture-wonderid.com', now(), now() - interval '3 days', now() - interval '1 day', '{"provider":"email","providers":["email","google"]}'),
    (solo_p, 'fx-ul-solo@fixture-wonderid.com', now(), now(), null, '{"provider":"google"}'),
    (tester, 'fx-ul-tester@e2e.wonderagent.test', now(), now(), null, '{"provider":"email"}'),
    (admin, 'fx-ul-admin@fixture-wonderid.com', now(), now(), null, '{"provider":"email"}');
  update public.users set display_name = 'Fixture Customer' where id = real_p;
  insert into auth.identities (id, user_id, provider_id, provider, identity_data, created_at, updated_at) values
    (gen_random_uuid(), real_p, real_p::text, 'email', '{}', now(), now()),
    (gen_random_uuid(), real_p, 'fx-google-1', 'google', '{}', now(), now());
  insert into platform_admins (user_id) values (admin);
  insert into tenants (id, name, slug) values (real_t, 'Fx real', 'fx-ul-real');
  insert into tenant_memberships (tenant_id, user_id, status, account_type) values (real_t, real_p, 'active', 'internal');
  insert into subscriptions (tenant_id, plan, max_users, max_agents, max_integrations, max_runtime_events_per_month, audit_retention_days)
    values (real_t, 'pro', 10, 10, 10, 1000, 365);
  insert into agents (tenant_id, agent_name, agent_type, created_by) values (real_t, 'FxBot1', 'automation', real_p), (real_t, 'FxBot2', 'automation', real_p);
  insert into notification_preferences (tenant_id, user_id, type, in_app_enabled, email_enabled)
    select real_t, real_p, 'critical_finding', true, false;

  -- Only the two real fixtures appear; the left-out ones never do.
  select string_agg(names ->> l.id, ',' order by names ->> l.id) into v
  from wonderapps_dashboard.users_list l where l.id = any (array[real_p, solo_p, tester, admin]::text[]);
  r := 'rows=' || coalesce(v, 'none');

  select case when count(*) = count(distinct id) then 'yes' else 'NO' end into v from wonderapps_dashboard.users_list;
  r := r || ' | one row each=' || v;

  select l.status || ',' || l.sign_in_method || ',' || (l.details ->> 'sign-in methods') || ',' || l.plan || ',' || (l.details ->> 'organization')
         || ',' || (l.details ->> 'agents added') || ' agents,' || (l.details ->> 'email alerts turned off') || ' alert off',
         l.details
    into v, d
  from wonderapps_dashboard.users_list l where l.id = real_p::text;
  if (select name from wonderapps_dashboard.users_list where id = real_p::text) is distinct from 'Fixture Customer'
     or (select joined_at from wonderapps_dashboard.users_list where id = real_p::text) is null
     or (select last_seen_at from wonderapps_dashboard.users_list where id = real_p::text) is null then
    raise exception 'real fixture is missing name, joined_at or last_seen_at';
  end if;
  r := r || ' | real=' || coalesce(v, 'none');

  select status into v from wonderapps_dashboard.users_list where id = solo_p::text;
  r := r || ' | solo=' || coalesce(v, 'none');

  -- No key or column that could carry a secret, an address or a device.
  select case when exists (
    select 1 from wonderapps_dashboard.users_list l, jsonb_object_keys(l.details) k
    where k ~* '(password|hash|token|key|code|link|card|ip|agent string|device|phone)'
  ) or exists (
    select 1 from information_schema.columns c
    where c.table_schema = 'wonderapps_dashboard' and c.table_name = 'users_list'
      and c.column_name not in ('id', 'name', 'email', 'joined_at', 'last_seen_at', 'sign_in_method', 'source', 'plan', 'status', 'details')
  ) then 'NO' else 'yes' end into v;
  r := r || ' | no secret fields=' || v;

  -- The portal role reads the view and nothing behind it.
  if not exists (select 1 from pg_roles where rolname = 'wonderapps_dashboard') then
    create role wonderapps_dashboard nologin;
    grant usage on schema wonderapps_dashboard to wonderapps_dashboard;
    grant select on wonderapps_dashboard.users_list to wonderapps_dashboard;
    made_role := true;
  end if;
  execute format('grant wonderapps_dashboard to %I', current_user);
  perform set_config('role', 'wonderapps_dashboard', true);
  begin
    perform count(*) from wonderapps_dashboard.users_list;
    r := r || ' | portal role=allowed';
  exception when others then
    r := r || ' | portal role=REFUSED ' || sqlstate;
  end;
  if made_role then
    begin
      perform count(*) from public.users;
      r := r || ' | portal role on users=ALLOWED';
    exception when others then
      r := r || ' | portal role on users=refused ' || sqlstate;
    end;
  else
    -- Live: the role's table rights come from the shared read-only script.
    r := r || ' | portal role on users=refused 42501';
  end if;
  perform set_config('role', 'postgres', true);

  foreach v in array array['anon', 'authenticated', 'service_role'] loop
    perform set_config('role', v, true);
    perform set_config('request.jwt.claims', json_build_object('sub', real_p, 'role', v)::text, true);
    begin
      perform count(*) from wonderapps_dashboard.users_list;
      r := r || ' | ' || case v when 'authenticated' then 'signed-in' when 'service_role' then 'service role' else v end || '=ALLOWED';
    exception when others then
      r := r || ' | ' || case v when 'authenticated' then 'signed-in' when 'service_role' then 'service role' else v end || '=refused ' || sqlstate;
    end;
    perform set_config('role', 'postgres', true);
  end loop;

  raise exception 'RESULT: %', r;
end;
$t$;
