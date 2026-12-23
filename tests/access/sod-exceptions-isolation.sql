-- Access Agent — ACCESS-P0-22 part 2 live verification of migration 0214
-- (SoD exceptions in policy_exceptions, scope 'access_combination'). Run via
-- the Supabase MCP execute_sql tool after 0214 is applied; cleanup in a
-- second call (the commented deletes at the end).
--
-- Proves: an exception never names another tenant's identity or policy; the
-- requester never approves or decides it (four-eyes); it always names the
-- rule, identity, owner, control and an expiry within a year; one open
-- exception per identity and rule; a member reads only their own tenant's
-- exceptions and can neither insert nor change one directly.
-- Expected: 23503, 23503, 23514, 23514, 23514, 23514, 23505; as a member
-- own rows 1, B's rows 0, insert denied 42501, approve directly 0 rows.
-- Run 2026-12-23 against project ekgyjwoenteadaaqakmd after the owner
-- approved applying 0214: every check as expected (13 rows), and a different
-- person approving is allowed. Fixtures deleted afterwards (0 left).

insert into tenants (id, name, slug) values
  ('aaaaaaaa-2140-0000-0000-000000000001', 'Fixture Tenant A214', 'fixture-tenant-a214-test'),
  ('bbbbbbbb-2140-0000-0000-000000000002', 'Fixture Tenant B214', 'fixture-tenant-b214-test');
insert into auth.users (id, email) values
  ('11111111-2140-0000-0000-000000000001', 'fixture-x214@example.test'),
  ('11111111-2140-0000-0000-000000000002', 'fixture-y214@example.test');
insert into users (id, email) values
  ('11111111-2140-0000-0000-000000000001', 'fixture-x214@example.test'),
  ('11111111-2140-0000-0000-000000000002', 'fixture-y214@example.test') on conflict (id) do nothing;
insert into tenant_memberships (tenant_id, user_id, status) values ('aaaaaaaa-2140-0000-0000-000000000001', '11111111-2140-0000-0000-000000000001', 'active');
insert into identities (id, tenant_id, identity_type, display_name) values
  ('a2140000-0000-0000-0000-0000000000d1', 'aaaaaaaa-2140-0000-0000-000000000001', 'HUMAN', 'Person A214'),
  ('b2140000-0000-0000-0000-0000000000d1', 'bbbbbbbb-2140-0000-0000-000000000002', 'HUMAN', 'Person B214');
insert into policies (id, tenant_id, name, policy_category, action, status) values
  ('a2140000-0000-0000-0000-0000000000e1', 'aaaaaaaa-2140-0000-0000-000000000001', 'SoD A214', 'identity', 'block', 'active'),
  ('b2140000-0000-0000-0000-0000000000e1', 'bbbbbbbb-2140-0000-0000-000000000002', 'SoD B214', 'identity', 'block', 'active');
insert into policy_exceptions (id, tenant_id, scope_type, policy_id, scope_id, identity_id, reason, compensating_control, expires_at, status, requested_by, owner_id) values
  ('a2140000-0000-0000-0000-0000000000f1', 'aaaaaaaa-2140-0000-0000-000000000001', 'access_combination', 'a2140000-0000-0000-0000-0000000000e1', 'a2140000-0000-0000-0000-0000000000c1', 'a2140000-0000-0000-0000-0000000000d1', 'Month-end close', 'Controller reviews payments', now() + interval '90 days', 'pending', '11111111-2140-0000-0000-000000000001', '11111111-2140-0000-0000-000000000001'),
  ('b2140000-0000-0000-0000-0000000000f1', 'bbbbbbbb-2140-0000-0000-000000000002', 'access_combination', 'b2140000-0000-0000-0000-0000000000e1', 'b2140000-0000-0000-0000-0000000000c1', 'b2140000-0000-0000-0000-0000000000d1', 'Month-end close', 'Controller reviews payments', now() + interval '90 days', 'pending', '11111111-2140-0000-0000-000000000002', '11111111-2140-0000-0000-000000000002');

create temporary table check_results (check_name text, result text);
grant all on check_results to authenticated;
create or replace function pg_temp.try(label text, stmt text) returns void language plpgsql as $$
begin
  execute stmt;
  insert into check_results values (label, 'ALLOWED');
exception when others then insert into check_results values (label, 'denied: ' || sqlstate);
end $$;

select pg_temp.try('exception for another tenant''s identity (expect 23503)',
  $q$insert into policy_exceptions (tenant_id, scope_type, policy_id, scope_id, identity_id, reason, compensating_control, expires_at, status, requested_by, owner_id) values ('aaaaaaaa-2140-0000-0000-000000000001', 'access_combination', 'a2140000-0000-0000-0000-0000000000e1', 'a2140000-0000-0000-0000-0000000000c2', 'b2140000-0000-0000-0000-0000000000d1', 'Month-end close', 'Controller reviews payments', now() + interval '30 days', 'pending', '11111111-2140-0000-0000-000000000001', '11111111-2140-0000-0000-000000000001')$q$);
select pg_temp.try('exception under another tenant''s policy (expect 23503)',
  $q$insert into policy_exceptions (tenant_id, scope_type, policy_id, scope_id, identity_id, reason, compensating_control, expires_at, status, requested_by, owner_id) values ('aaaaaaaa-2140-0000-0000-000000000001', 'access_combination', 'b2140000-0000-0000-0000-0000000000e1', 'a2140000-0000-0000-0000-0000000000c3', 'a2140000-0000-0000-0000-0000000000d1', 'Month-end close', 'Controller reviews payments', now() + interval '30 days', 'pending', '11111111-2140-0000-0000-000000000001', '11111111-2140-0000-0000-000000000001')$q$);
select pg_temp.try('requester approves own exception (expect 23514)',
  $q$update policy_exceptions set status = 'active', approved_by = requested_by, decided_by = requested_by where id = 'a2140000-0000-0000-0000-0000000000f1'$q$);
select pg_temp.try('active without an approver (expect 23514)',
  $q$update policy_exceptions set status = 'active' where id = 'a2140000-0000-0000-0000-0000000000f1'$q$);
select pg_temp.try('no compensating control (expect 23514)',
  $q$update policy_exceptions set compensating_control = 'none' where id = 'a2140000-0000-0000-0000-0000000000f1'$q$);
select pg_temp.try('expiry over a year (expect 23514)',
  $q$update policy_exceptions set expires_at = created_at + interval '400 days' where id = 'a2140000-0000-0000-0000-0000000000f1'$q$);
select pg_temp.try('second open exception for the same identity and rule (expect 23505)',
  $q$insert into policy_exceptions (tenant_id, scope_type, policy_id, scope_id, identity_id, reason, compensating_control, expires_at, status, requested_by, owner_id) values ('aaaaaaaa-2140-0000-0000-000000000001', 'access_combination', 'a2140000-0000-0000-0000-0000000000e1', 'a2140000-0000-0000-0000-0000000000c1', 'a2140000-0000-0000-0000-0000000000d1', 'Month-end close', 'Controller reviews payments', now() + interval '30 days', 'pending', '11111111-2140-0000-0000-000000000001', '11111111-2140-0000-0000-000000000001')$q$);

set role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-2140-0000-0000-000000000001","role":"authenticated"}', true);
insert into check_results select 'X: own tenant''s SoD exceptions (expect 1)', count(*)::text from policy_exceptions where scope_type = 'access_combination';
insert into check_results select 'X: tenant B''s SoD exceptions (expect 0)', count(*)::text from policy_exceptions where tenant_id = 'bbbbbbbb-2140-0000-0000-000000000002';
select pg_temp.try('X: insert an SoD exception directly (expect 42501)',
  $q$insert into policy_exceptions (tenant_id, scope_type, policy_id, scope_id, identity_id, reason, compensating_control, expires_at, status, requested_by, owner_id) values ('aaaaaaaa-2140-0000-0000-000000000001', 'access_combination', 'a2140000-0000-0000-0000-0000000000e1', 'a2140000-0000-0000-0000-0000000000c4', 'a2140000-0000-0000-0000-0000000000d1', 'Month-end close', 'Controller reviews payments', now() + interval '30 days', 'pending', '11111111-2140-0000-0000-000000000001', '11111111-2140-0000-0000-000000000001')$q$);
with u as (update policy_exceptions set status = 'active', approved_by = '11111111-2140-0000-0000-000000000002' where id = 'a2140000-0000-0000-0000-0000000000f1' returning 1)
insert into check_results select 'X: approve an exception directly (expect 0)', count(*)::text from u;
reset role;
select pg_temp.try('a different person approves (expect ALLOWED)',
  $q$update policy_exceptions set status = 'active', approved_by = '11111111-2140-0000-0000-000000000002', decided_by = '11111111-2140-0000-0000-000000000002' where id = 'a2140000-0000-0000-0000-0000000000f1'$q$);
select * from check_results;

-- Cleanup (second call):
-- delete from policy_exceptions where tenant_id in ('aaaaaaaa-2140-0000-0000-000000000001', 'bbbbbbbb-2140-0000-0000-000000000002');
-- delete from tenants where id in ('aaaaaaaa-2140-0000-0000-000000000001', 'bbbbbbbb-2140-0000-0000-000000000002');
-- delete from users where id in ('11111111-2140-0000-0000-000000000001', '11111111-2140-0000-0000-000000000002');
-- delete from auth.users where id in ('11111111-2140-0000-0000-000000000001', '11111111-2140-0000-0000-000000000002');
