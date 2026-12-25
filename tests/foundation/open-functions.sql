-- Foundation — verification of migration 0223 (ID-11): which SECURITY
-- DEFINER functions a signed-in user may call directly, and that the two
-- restricted ones are refused while the paths that use them still work.
-- Self-cleaning: one block ending in an exception, so every fixture rolls
-- back. Runs via execute_sql, or psql against the local database.
-- Expected: "unexpected=none missing=none | anon=resolve_tenant_host | owner check=refused 42501 | old envs=refused 42501 | owner lists=1 | owner renames=Fixture Open | other renames=refused 42501 | name 80=ok | name 81=refused 22023 | blank name=refused 22023"
do $t$
declare
  u constant uuid := '11111111-2230-0000-0000-000000000001';
  other constant uuid := '11111111-2230-0000-0000-000000000002';
  -- Every SECURITY DEFINER function in public that `authenticated` may run.
  -- Adding one means adding it here, with its reason in a migration comment.
  allowed constant text[] := array[
    'create_first_tenant_for_current_user(tenant_name text, tenant_slug text)',
    'create_first_tenant_for_current_user(tenant_name text, tenant_slug text, p_environment text)',
    'create_tenant_with_owner(tenant_name text, tenant_slug text)',
    'create_tenant_with_owner(tenant_name text, tenant_slug text, p_environment text)',
    'current_tenant_ids()',
    'has_tenant_permission(p_tenant uuid, p_key text)',
    'my_managed_organizations()',
    'my_memberships()',
    'my_organization_environments()',
    'my_session_policy()',
    'owner_rename_organization(p_tenant uuid, p_name text)',
    'owner_set_organization_disabled(p_tenant uuid, p_disabled boolean)',
    'resolve_tenant_host(p_subdomain text, p_hostname text)',
    'tenant_slug_available(p_slug text)'
  ];
  actual text[];
  t uuid;
  r text := '';
begin
  select coalesce(array_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' order by 1), '{}') into actual
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prosecdef and has_function_privilege('authenticated', p.oid, 'execute');
  r := 'unexpected=' || coalesce((select string_agg(a, ',') from unnest(actual) a where a <> all (allowed)), 'none')
    || ' missing=' || coalesce((select string_agg(a, ',') from unnest(allowed) a where a <> all (actual)), 'none');
  r := r || ' | anon=' || coalesce((select string_agg(p.proname, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute')), 'none');

  insert into auth.users (id, email) values (u, 'fx-open223@example.test'), (other, 'fx-other223@example.test');
  insert into users (id, email) values (u, 'fx-open223@example.test'), (other, 'fx-other223@example.test') on conflict (id) do nothing;

  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  t := create_tenant_with_owner('Fixture 223', 'fx-open223', 'production');

  -- Denied: the restricted functions, called directly.
  begin perform is_organization_owner(t); r := r || ' | owner check=ALLOWED'; exception when others then r := r || ' | owner check=refused ' || sqlstate; end;
  begin perform my_tenant_environments(); r := r || ' | old envs=ALLOWED'; exception when others then r := r || ' | old envs=refused ' || sqlstate; end;

  -- Allowed: the owner paths that use is_organization_owner() inside still work.
  r := r || ' | owner lists=' || (select count(*) from my_managed_organizations() where tenant_id = t);
  perform owner_rename_organization(t, 'Fixture Open');
  r := r || ' | owner renames=' || (select name from tenants where id = t);

  -- Denied: another account is still refused by the ownership check.
  perform set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  begin perform owner_rename_organization(t, 'Hijack'); r := r || ' | other renames=ALLOWED'; exception when others then r := r || ' | other renames=refused ' || sqlstate; end;

  -- The name rule, enforced by the database for direct calls.
  begin perform create_tenant_with_owner(repeat('a', 80), 'fx-name223-a'); r := r || ' | name 80=ok'; exception when others then r := r || ' | name 80=refused ' || sqlstate; end;
  begin perform create_tenant_with_owner(repeat('a', 81), 'fx-name223-b'); r := r || ' | name 81=ALLOWED'; exception when others then r := r || ' | name 81=refused ' || sqlstate; end;
  begin perform create_tenant_with_owner('   ', 'fx-name223-c', 'production'); r := r || ' | blank name=ALLOWED'; exception when others then r := r || ' | blank name=refused ' || sqlstate; end;
  perform set_config('role', 'postgres', true);

  raise exception 'RESULT: %', r;
end
$t$;
