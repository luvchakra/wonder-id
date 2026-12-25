-- Platform — verification of migrations 0219, 0225 and 0226 (ID-26: export and deletion of a
-- closed organization). Self-cleaning: one block ending in an exception, so
-- every fixture rolls back and nothing is deleted. Runs via execute_sql, or
-- on a local copy of the schema.
-- Expected (after 0226): plan open=0 | plan blocker=TIMELINE_NOT_SET |
-- export secret column=absent | export bad table=refused 22023 |
-- same person=refused 42501 | switched off=refused 42501 |
-- on without timeline=refused 23514 | timeline set=AUDIT_RETENTION |
-- test org=true/deletable | real org test=false |
-- too young=refused 22023 | hold=LEGAL_HOLD | env open=ENVIRONMENT_STILL_OPEN |
-- purged rows>0=true | rows left=0 | audit left=0 | merges left=0 |
-- request=completed | vendor audit=1 | other org rows kept=true |
-- member reads plan=refused 42501
do $t$
declare
  u1 constant uuid := '11111111-2190-0000-0000-000000000001';
  u2 constant uuid := '11111111-2190-0000-0000-000000000002';
  u3 constant uuid := '11111111-2190-0000-0000-000000000003';
  tt uuid;
  t uuid;
  other uuid;
  env uuid;
  i1 uuid;
  i2 uuid;
  req uuid;
  tbl text;
  n bigint;
  left_rows bigint := 0;
  other_before bigint;
  r text := '';
begin
  insert into auth.users (id, email) values (u1, 'fx-purge219a@example.test'), (u2, 'fx-purge219b@example.test');
  insert into users (id, email) values (u1, 'fx-purge219a@example.test'), (u2, 'fx-purge219b@example.test') on conflict (id) do nothing;
  insert into platform_admins (user_id) values (u1), (u2) on conflict do nothing;
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u1, 'role', 'authenticated')::text, true);
  t := create_tenant_with_owner('Fixture Purge', 'fx-purge219');
  other := create_tenant_with_owner('Fixture Keep', 'fx-keep219');
  perform set_config('role', 'postgres', true);
  tt := create_tenant_with_owner('Fixture Test Org', 'e2e-purge219');
  perform set_config('role', 'postgres', true);
  env := create_tenant_environment(t, 'development');
  update tenants set status = 'deprovisioned' where id = env;
  -- A member with a real address makes t a real organization (0226: test organizations skip the audit rule).
  insert into auth.users (id, email) values (u3, 'fx-purge219c@acme-real.invalid');
  insert into users (id, email) values (u3, 'fx-purge219c@acme-real.invalid') on conflict (id) do nothing;
  insert into tenant_memberships (tenant_id, user_id, status) values (t, u3, 'active');

  insert into identities (tenant_id, identity_type, display_name) values (t, 'HUMAN', 'Ada') returning id into i1;
  insert into identities (tenant_id, identity_type, display_name) values (t, 'HUMAN', 'Ada 2') returning id into i2;
  insert into identity_merges (tenant_id, survivor_identity_id, merged_identity_id, survivor_before, merged_before) values (t, i1, i2, '{}', '{}');
  insert into tenant_smtp_settings (tenant_id, host, port, security, from_email, encrypted_password)
    values (t, 'smtp.example.test', 465, 'ssl', 'a@example.test', 'cipher');
  insert into audit_logs (tenant_id, actor_type, action, object_type, object_id, outcome) values (t, 'user', 'fixture.action', 'tenant', t::text, 'success');

  r := 'plan open=' || (select count(*) from organization_purge_plan(t));
  update tenants set status = 'deprovisioned' where id = t;
  r := r || ' | plan blocker=' || (select coalesce(blocker, 'none') from organization_purge_plan(t));

  r := r || ' | export secret column=' || (select case when x ? 'encrypted_password' then 'PRESENT' when x ->> 'host' = 'smtp.example.test' then 'absent' else 'NO ROW' end
    from (select export_organization_rows(t, 'tenant_smtp_settings', 0, 10) -> 0 as x) e);
  begin perform export_organization_rows(t, 'pg_authid', 0, 10); r := r || ' | export bad table=ALLOWED'; exception when others then r := r || ' | export bad table=refused ' || sqlstate; end;

  insert into organization_purge_requests (tenant_id, tenant_slug, tenant_name, reason, requested_by) values (t, 'fx-purge219', 'Fixture Purge', 'fixture', u1) returning id into req;
  begin perform purge_organization(req, u1); r := r || ' | same person=ALLOWED'; exception when others then r := r || ' | same person=refused ' || sqlstate; end;
  begin perform purge_organization(req, u2); r := r || ' | switched off=ALLOWED'; exception when others then r := r || ' | switched off=refused ' || sqlstate; end;
  begin update platform_organization_purge_settings set enabled = true; r := r || ' | on without timeline=ALLOWED'; exception when others then r := r || ' | on without timeline=refused ' || sqlstate; end;
  update platform_organization_purge_settings set grace_days = 30, enabled = true;
  r := r || ' | timeline set=' || (select blocker from organization_purge_plan(t));
  -- A test organization with a fresh audit row is not held by the audit rule, only by the timeline.
  insert into audit_logs (tenant_id, actor_type, action, object_type, object_id, outcome) values (tt, 'user', 'fixture.action', 'tenant', tt::text, 'success');
  update tenants set status = 'deprovisioned' where id = tt;
  set local session_replication_role = replica;
  update tenants set updated_at = now() - interval '60 days' where id = tt;
  set local session_replication_role = origin;
  r := r || ' | test org=' || (select test_organization || '/' || coalesce(blocker, 'deletable') from organization_purge_plan(tt));
  r := r || ' | real org test=' || (select test_organization from organization_purge_plan(t));
  begin perform purge_organization(req, u2); r := r || ' | too young=ALLOWED'; exception when others then r := r || ' | too young=refused ' || sqlstate; end;

  -- Age the organization past its retention (triggers off only for this backdating).
  set local session_replication_role = replica;
  update audit_logs set created_at = now() - interval '400 days' where tenant_id = t;
  update tenants set updated_at = now() - interval '60 days' where id = t;
  set local session_replication_role = origin;

  insert into privacy_legal_holds (tenant_id, name, reason, data_categories, placed_by) values (t, 'Hold', 'Fixture legal hold for the purge test', '{audit_logs}', u1);
  r := r || ' | hold=' || (select coalesce(blocker, 'none') from organization_purge_plan(t));
  update privacy_legal_holds set released_at = now(), released_by = u1 where tenant_id = t;

  update tenants set status = 'active' where id = env;
  r := r || ' | env open=' || (select coalesce(blocker, 'none') from organization_purge_plan(t));
  update tenants set status = 'deprovisioned' where id = env;
  set local session_replication_role = replica;
  update tenants set updated_at = now() - interval '60 days' where id = t;
  set local session_replication_role = origin;

  select count(*) into other_before from tenant_memberships where tenant_id = other;
  r := r || ' | purged rows>0=' || (purge_organization(req, u2) > 0);
  for tbl in select organization_data_tables() loop
    execute format('select count(*) from public.%I where tenant_id = $1', tbl) into n using t;
    left_rows := left_rows + n;
  end loop;
  r := r || ' | rows left=' || left_rows;
  r := r || ' | audit left=' || (select count(*) from audit_logs where tenant_id = t);
  r := r || ' | merges left=' || (select count(*) from identity_merges where tenant_id = t);
  r := r || ' | request=' || (select status from organization_purge_requests where id = req);
  r := r || ' | vendor audit=' || (select count(*) from platform_audit_logs where action = 'platform.organization_purged' and old_value ->> 'tenantId' = t::text);
  r := r || ' | other org rows kept=' || ((select count(*) from tenant_memberships where tenant_id = other) = other_before and other_before > 0);

  -- A customer member can call none of it.
  perform set_config('role', 'authenticated', true);
  begin perform organization_purge_plan(null); r := r || ' | member reads plan=ALLOWED'; exception when others then r := r || ' | member reads plan=refused ' || sqlstate; end;
  perform set_config('role', 'postgres', true);
  raise exception 'RESULTS: %', r;
end $t$;
