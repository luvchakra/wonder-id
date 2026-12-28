-- Foundation — verification of migration 0232: who the WonderApps portal
-- leaves out (wonderapps_dashboard.left_out) and that new_members_by_source
-- follows the same rule. Fixture addresses only; never a real address.
-- Self-cleaning: one block ending in an exception, so every fixture rolls
-- back. Runs via execute_sql, or psql against the local database.
-- Expected: "people=admin,auto,deleted,demo,excluded,own,own+tag,tester | counted=real | orgs=demo,empty,excluded,ours | kept orgs=mixed,real | members=demo:demo,mixed:own,ours:own | signed-in left_out=refused 42501 | signed-in own_addresses=refused 42501"
do $t$
declare
  base constant text := '11111111-2320-0000-0000-0000000000';
  real_p uuid := (base || '01')::uuid;      -- a real customer: counts
  own_p uuid := (base || '02')::uuid;       -- matches own_addresses
  owntag_p uuid := (base || '03')::uuid;    -- own address with a +tag
  tester uuid := (base || '04')::uuid;      -- a .test address
  admin uuid := (base || '05')::uuid;       -- platform administrator
  demo_p uuid := (base || '06')::uuid;      -- only in the demo organization
  excluded uuid := (base || '07')::uuid;    -- listed in excluded_accounts
  deleted_p uuid := (base || '08')::uuid;   -- deleted account, scrambled address
  auto_p uuid := (base || '09')::uuid;      -- automation account
  real_t uuid := (base || '91')::uuid;      -- real customer only
  ours_t uuid := (base || '92')::uuid;      -- only our people
  mixed_t uuid := (base || '93')::uuid;     -- our person and a real customer
  empty_t uuid := (base || '94')::uuid;     -- nobody left in it
  excl_t uuid := (base || '95')::uuid;      -- listed in excluded_accounts
  demo_t uuid;
  ids uuid[];
  r text := '';
  v text;
  names jsonb;
begin
  ids := array[real_p, own_p, owntag_p, tester, admin, demo_p, excluded, deleted_p, auto_p];
  names := jsonb_build_object(real_p, 'real', own_p, 'own', owntag_p, 'own+tag', tester, 'tester', admin, 'admin',
    demo_p, 'demo', excluded, 'excluded', deleted_p, 'deleted', auto_p, 'auto',
    real_t, 'real', ours_t, 'ours', mixed_t, 'mixed', empty_t, 'empty', excl_t, 'excluded');
  create temp table fx_before on commit drop as
    select coalesce(sum(members), 0) as n from wonderapps_dashboard.new_members_by_source;

  insert into auth.users (id, email, email_confirmed_at, deleted_at) values
    (real_p, 'fx-lo-customer@fixture-wonderid.com', now(), null),
    (own_p, 'FX-LO-Owner@fixture-wonderid.com', now(), null),
    (owntag_p, 'fx-lo-owner+try1@fixture-wonderid.com', now(), null),
    (tester, 'fx-lo-tester@e2e.wonderagent.test', now(), null),
    (admin, 'fx-lo-admin@fixture-wonderid.com', now(), null),
    (demo_p, 'fx-lo-demo@fixture-wonderid.com', now(), null),
    (excluded, 'fx-lo-excluded@fixture-wonderid.com', now(), null),
    (deleted_p, 'Xq7scrambledNotAnAddress', now(), now()),
    (auto_p, 'fx-lo-auto@fixture-wonderid.com', now(), null);
  insert into wonderapps_dashboard.own_addresses (pattern) values ('fx-lo-owner@fixture-wonderid.com');
  insert into platform_admins (user_id) values (admin);
  insert into wonderapps_dashboard.excluded_accounts (account_id, note) values (excluded::text, 'fixture'), (excl_t::text, 'fixture');
  insert into tenants (id, name, slug) values
    (real_t, 'Fx real', 'fx-lo-real'), (ours_t, 'Fx ours', 'fx-lo-ours'), (mixed_t, 'Fx mixed', 'fx-lo-mixed'),
    (empty_t, 'Fx empty', 'fx-lo-empty'), (excl_t, 'Fx excluded', 'fx-lo-excluded');
  insert into tenants (name, slug) values ('Northwind fixture', 'northwind-financial') on conflict (slug) do nothing;
  select id into demo_t from tenants where slug = 'northwind-financial';
  names := names || jsonb_build_object(demo_t, 'demo');
  insert into tenant_memberships (tenant_id, user_id, status, account_type) values
    (real_t, real_p, 'active', 'internal'),
    (ours_t, own_p, 'active', 'internal'),
    (mixed_t, own_p, 'active', 'internal'),
    (mixed_t, real_p, 'active', 'internal'),
    (excl_t, real_p, 'active', 'internal'),
    (demo_t, demo_p, 'active', 'internal'),
    (real_t, auto_p, 'active', 'automation');

  -- People left out: every fixture but the real customer.
  select string_agg(names ->> o.id, ',' order by names ->> o.id) into v
  from wonderapps_dashboard.left_out o where o.kind = 'person' and o.id::uuid = any (ids);
  r := 'people=' || coalesce(v, 'none');

  -- Only the real customer is added to the portal's new members.
  select case when sum(members) - (select n from fx_before) = 1
              and not exists (select 1 from wonderapps_dashboard.left_out o where o.id = real_p::text)
         then 'real' else 'WRONG' end into v
  from wonderapps_dashboard.new_members_by_source;
  r := r || ' | counted=' || v;

  select string_agg(names ->> o.id, ',' order by names ->> o.id) into v
  from wonderapps_dashboard.left_out o
  where o.kind = 'tenant' and o.id::uuid = any (array[real_t, ours_t, mixed_t, empty_t, excl_t, demo_t]);
  r := r || ' | orgs=' || coalesce(v, 'none');

  select string_agg(names ->> t::text, ',' order by names ->> t::text) into v
  from unnest(array[real_t, ours_t, mixed_t, empty_t, excl_t, demo_t]) t
  where not exists (select 1 from wonderapps_dashboard.left_out o where o.id = t::text);
  r := r || ' | kept orgs=' || coalesce(v, 'none');

  -- Membership rows left out, as organization:person (the automation and
  -- excluded-org rows are left out too; shown here are the ones that name
  -- our people or the demo).
  select string_agg(x, ',' order by x) into v from (
  select (names ->> m.tenant_id::text) || ':' || (names ->> m.user_id::text) as x
  from tenant_memberships m
  join wonderapps_dashboard.left_out o on o.id = m.id::text and o.kind = 'member'
  where m.user_id = any (array[own_p, demo_p])) mm;
  r := r || ' | members=' || coalesce(v, 'none');

  if exists (select 1 from wonderapps_dashboard.left_out where id is null) then
    raise exception 'left_out has a null id';
  end if;

  -- A signed-in customer reaches neither.
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', real_p, 'role', 'authenticated')::text, true);
  begin
    perform count(*) from wonderapps_dashboard.left_out;
    r := r || ' | signed-in left_out=ALLOWED';
  exception when others then
    r := r || ' | signed-in left_out=refused ' || sqlstate;
  end;
  begin
    perform count(*) from wonderapps_dashboard.own_addresses;
    r := r || ' | signed-in own_addresses=ALLOWED';
  exception when others then
    r := r || ' | signed-in own_addresses=refused ' || sqlstate;
  end;
  perform set_config('role', 'postgres', true);

  raise exception 'RESULT: %', r;
end;
$t$;
