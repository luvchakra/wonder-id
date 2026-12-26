-- Foundation — verification of migration 0229 (ID-55): where new members
-- come from, and the portal's totals-only view.
-- Self-cleaning: one block ending in an exception, so every fixture rolls
-- back. Runs via execute_sql, or psql against the local database. Where the
-- portal's role does not exist (a throwaway database), it is created inside
-- the block and given the migration's grants, then rolled back.
-- Expected: "counted=unknown//:+1,youtube/video/ww-p1:+1 | write once=refused 42501 | portal view=ok | portal table=refused 42501 | portal exclusions=refused 42501 | signed-in view=refused 42501 | signed-in table=refused 42501 | deleted with account=0"
do $t$
declare
  base constant text := '11111111-2290-0000-0000-0000000000';
  member uuid := (base || '01')::uuid;      -- tagged, confirmed: counted as youtube
  norecord uuid := (base || '02')::uuid;    -- confirmed, no record: unknown
  unconfirmed uuid := (base || '03')::uuid; -- never confirmed: not counted yet
  tester uuid := (base || '04')::uuid;      -- a .test address
  admin uuid := (base || '05')::uuid;       -- platform administrator
  demo uuid := (base || '06')::uuid;        -- only in the demo organization
  excluded uuid := (base || '07')::uuid;    -- listed in excluded_accounts
  demo_tenant uuid := (base || '99')::uuid;
  r text := '';
  v text;
  ids uuid[];
begin
  ids := array[member, norecord, unconfirmed, tester, admin, demo, excluded];
  -- Today's totals before the fixtures: the difference afterwards is what they add.
  create temp table fx_before on commit drop as select * from wonderapps_dashboard.new_members_by_source where day = (now() at time zone 'Asia/Kolkata')::date;
  insert into auth.users (id, email, email_confirmed_at) values
    (member, 'fx-src-member@fixture-wonderid.com', now()),
    (norecord, 'fx-src-norecord@fixture-wonderid.com', now()),
    (unconfirmed, 'fx-src-unconfirmed@fixture-wonderid.com', null),
    (tester, 'fx-src-tester@e2e.wonderagent.test', now()),
    (admin, 'fx-src-admin@fixture-wonderid.com', now()),
    (demo, 'fx-src-demo@fixture-wonderid.com', now()),
    (excluded, 'fx-src-excluded@fixture-wonderid.com', now());
  insert into platform_admins (user_id) values (admin);
  insert into tenants (id, name, slug) values (demo_tenant, 'Northwind fixture', 'northwind-financial')
    on conflict (slug) do nothing;
  select id into demo_tenant from tenants where slug = 'northwind-financial';
  insert into tenant_memberships (tenant_id, user_id, status) values (demo_tenant, demo, 'active');
  insert into wonderapps_dashboard.excluded_accounts (account_id, note) values (excluded::text, 'fixture');
  insert into member_sources (user_id, source, medium, campaign, landing) values
    (member, 'youtube', 'video', 'ww-p1', '/welcome'),
    (unconfirmed, 'instagram', '', '', '/'),
    (tester, 'google', '', '', '/'),
    (admin, 'direct', '', '', '/'),
    (demo, 'direct', '', '', '/'),
    (excluded, 'direct', '', '', '/');

  -- Only the confirmed, tagged member and the confirmed member with no record are added.
  select string_agg(a.source || '/' || a.medium || '/' || a.campaign || ':+' || (a.members - coalesce(b.members, 0)), ',' order by a.source) into v
  from wonderapps_dashboard.new_members_by_source a
  left join fx_before b using (day, source, medium, campaign, landing)
  where a.day = (now() at time zone 'Asia/Kolkata')::date and a.members <> coalesce(b.members, 0);
  r := 'counted=' || coalesce(v, 'none');

  begin
    update member_sources set source = 'google' where user_id = member;
    r := r || ' | write once=ALLOWED';
  exception when others then
    r := r || ' | write once=refused ' || sqlstate;
  end;

  -- The portal's role: the view, never the table or the exclusion list.
  if not exists (select 1 from pg_roles where rolname = 'wonderapps_dashboard') then
    create role wonderapps_dashboard nologin;
    grant usage on schema wonderapps_dashboard to wonderapps_dashboard;
    grant select on wonderapps_dashboard.new_members_by_source to wonderapps_dashboard;
  end if;
  execute 'grant wonderapps_dashboard to ' || quote_ident(current_user);
  perform set_config('role', 'wonderapps_dashboard', true);
  begin
    perform count(*) from wonderapps_dashboard.new_members_by_source;
    r := r || ' | portal view=ok';
  exception when others then
    r := r || ' | portal view=refused ' || sqlstate;
  end;
  begin
    perform count(*) from public.member_sources;
    r := r || ' | portal table=ALLOWED';
  exception when others then
    r := r || ' | portal table=refused ' || sqlstate;
  end;
  begin
    perform count(*) from wonderapps_dashboard.excluded_accounts;
    r := r || ' | portal exclusions=ALLOWED';
  exception when others then
    r := r || ' | portal exclusions=refused ' || sqlstate;
  end;

  -- A signed-in customer reaches neither.
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', member, 'role', 'authenticated')::text, true);
  begin
    perform count(*) from wonderapps_dashboard.new_members_by_source;
    r := r || ' | signed-in view=ALLOWED';
  exception when others then
    r := r || ' | signed-in view=refused ' || sqlstate;
  end;
  begin
    perform count(*) from public.member_sources;
    r := r || ' | signed-in table=ALLOWED';
  exception when others then
    r := r || ' | signed-in table=refused ' || sqlstate;
  end;
  perform set_config('role', 'postgres', true);

  -- Deleted with the account.
  delete from auth.users where id = member;
  r := r || ' | deleted with account=' || (select count(*) from member_sources where user_id = member);

  raise exception 'RESULT: %', r;
end;
$t$;
