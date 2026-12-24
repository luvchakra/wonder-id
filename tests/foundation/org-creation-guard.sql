-- Foundation — live verification of migration 0221 (ID-27): every
-- organization created through create_tenant_with_owner() leaves one
-- `tenant.created` audit event written by the database, automatic ones are
-- marked, and one account may create at most 10 in 24 hours, however it
-- calls the function. Self-cleaning: one block ending in an exception, so
-- every fixture rolls back. Runs via execute_sql.
-- Expected: "audited=1 env=development | first automatic=true | 10th=ok | 11th=refused P0429 | other account=ok"
do $t$
declare
  u constant uuid := '11111111-2190-0000-0000-000000000001';
  first_user constant uuid := '11111111-2190-0000-0000-000000000002';
  other constant uuid := '11111111-2190-0000-0000-000000000003';
  t uuid;
  i int;
  r text := '';
begin
  insert into auth.users (id, email) values (u, 'fx-u219@example.test'), (first_user, 'fx-first219@example.test'), (other, 'fx-other219@example.test');
  insert into users (id, email) values (u, 'fx-u219@example.test'), (first_user, 'fx-first219@example.test'), (other, 'fx-other219@example.test') on conflict (id) do nothing;

  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  t := create_tenant_with_owner('Fixture 219', 'fx-org219-0', 'development');
  perform set_config('role', 'postgres', true);
  r := r || 'audited=' || (select count(*) from audit_logs where tenant_id = t and action = 'tenant.created' and actor_id = u)
         || ' env=' || (select metadata->>'environment' from audit_logs where tenant_id = t and action = 'tenant.created');

  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', first_user, 'role', 'authenticated')::text, true);
  t := create_first_tenant_for_current_user('First 219', 'fx-first219', 'production');
  perform set_config('role', 'postgres', true);
  r := r || ' | first automatic=' || (select metadata->>'automatic' from audit_logs where tenant_id = t and action = 'tenant.created');

  -- Nine more (ten in all), straight through the 2-argument function as a direct API caller would.
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  for i in 1..9 loop
    perform create_tenant_with_owner('Fixture 219', 'fx-org219-' || i);
  end loop;
  r := r || ' | 10th=ok';
  begin perform create_tenant_with_owner('Fixture 219', 'fx-org219-x'); r := r || ' | 11th=ALLOWED'; exception when others then r := r || ' | 11th=refused ' || sqlstate; end;

  perform set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  begin perform create_tenant_with_owner('Other 219', 'fx-other219'); r := r || ' | other account=ok'; exception when others then r := r || ' | other account=refused ' || sqlstate; end;
  perform set_config('role', 'postgres', true);

  raise exception 'RESULT: %', r;
end
$t$;
