-- Access Agent — ACCESS-P0-45 live verification of migration 0216 (the
-- vault). Run via the Supabase SQL editor or execute_sql after 0216 is
-- applied (owner's go-ahead first); cleanup in a second call (the commented
-- deletes at the end).
--
-- Proves: a credential never names another tenant's account; a stored
-- password is never changed; the requester never decides their own
-- checkout; one open checkout per credential; a password is revealed once.
-- As members: X (vault.read through IAM_ADMIN) sees only tenant A's
-- credentials and checkouts and never a stored password; Y (no vault
-- permission) sees no credential and only their own checkouts; nobody
-- inserts or changes a row directly.
-- Run 2026-12-24 against project ekgyjwoenteadaaqakmd after the owner
-- approved applying 0215 and 0216: all 12 checks as expected; fixtures
-- deleted afterwards (0 left).
-- Expected: 23503, 23514, 23514, 23505, 23514; X: 1, 0, 0 (versions),
-- insert denied 42501, update denied 42501; Y: 0, own checkouts 1.

insert into tenants (id, name, slug) values
  ('aaaaaaaa-2160-0000-0000-000000000001', 'Fixture Tenant A216', 'fixture-tenant-a216-test'),
  ('bbbbbbbb-2160-0000-0000-000000000002', 'Fixture Tenant B216', 'fixture-tenant-b216-test');
insert into auth.users (id, email) values
  ('11111111-2160-0000-0000-000000000001', 'fixture-x216@example.test'),
  ('11111111-2160-0000-0000-000000000002', 'fixture-y216@example.test');
insert into users (id, email) values
  ('11111111-2160-0000-0000-000000000001', 'fixture-x216@example.test'),
  ('11111111-2160-0000-0000-000000000002', 'fixture-y216@example.test') on conflict (id) do nothing;
insert into tenant_memberships (tenant_id, user_id, status) values
  ('aaaaaaaa-2160-0000-0000-000000000001', '11111111-2160-0000-0000-000000000001', 'active'),
  ('aaaaaaaa-2160-0000-0000-000000000001', '11111111-2160-0000-0000-000000000002', 'active');
insert into user_roles (tenant_id, user_id, role_id)
  select 'aaaaaaaa-2160-0000-0000-000000000001', '11111111-2160-0000-0000-000000000001', id from roles where tenant_id is null and name = 'IAM_ADMIN';
insert into applications (id, tenant_id, name) values
  ('b2160000-0000-0000-0000-0000000000a1', 'bbbbbbbb-2160-0000-0000-000000000002', 'App B216');
insert into accounts (id, tenant_id, application_id, external_account_ref, account_type) values
  ('b2160000-0000-0000-0000-0000000000b1', 'bbbbbbbb-2160-0000-0000-000000000002', 'b2160000-0000-0000-0000-0000000000a1', 'root', 'privileged');
insert into vault_credentials (id, tenant_id, name, current_version) values
  ('a2160000-0000-0000-0000-0000000000c1', 'aaaaaaaa-2160-0000-0000-000000000001', 'Vault A216', 1),
  ('b2160000-0000-0000-0000-0000000000c1', 'bbbbbbbb-2160-0000-0000-000000000002', 'Vault B216', 1);
insert into vault_credential_versions (tenant_id, credential_id, version, ciphertext) values
  ('aaaaaaaa-2160-0000-0000-000000000001', 'a2160000-0000-0000-0000-0000000000c1', 1, 'iv.tag.data'),
  ('bbbbbbbb-2160-0000-0000-000000000002', 'b2160000-0000-0000-0000-0000000000c1', 1, 'iv.tag.data');
insert into vault_checkouts (id, tenant_id, credential_id, requested_by, reason, window_minutes, status) values
  ('a2160000-0000-0000-0000-0000000000d1', 'aaaaaaaa-2160-0000-0000-000000000001', 'a2160000-0000-0000-0000-0000000000c1', '11111111-2160-0000-0000-000000000002', 'Fixture checkout A216', 30, 'pending'),
  ('b2160000-0000-0000-0000-0000000000d1', 'bbbbbbbb-2160-0000-0000-000000000002', 'b2160000-0000-0000-0000-0000000000c1', '11111111-2160-0000-0000-000000000002', 'Fixture checkout B216', 30, 'pending');

create temporary table check_results (check_name text, result text);
grant all on check_results to authenticated;
create or replace function pg_temp.try(label text, stmt text) returns void language plpgsql as $$
begin
  execute stmt;
  insert into check_results values (label, 'ALLOWED');
exception when others then insert into check_results values (label, 'denied: ' || sqlstate);
end $$;

select pg_temp.try('credential for another tenant''s account (expect 23503)',
  $q$insert into vault_credentials (tenant_id, name, account_id) values ('aaaaaaaa-2160-0000-0000-000000000001', 'Cross', 'b2160000-0000-0000-0000-0000000000b1')$q$);
select pg_temp.try('change a stored password (expect 23514)',
  $q$update vault_credential_versions set ciphertext = 'x' where credential_id = 'a2160000-0000-0000-0000-0000000000c1'$q$);
select pg_temp.try('requester approves own checkout (expect 23514)',
  $q$update vault_checkouts set status = 'approved', decided_by = requested_by, approved_until = now() + interval '30 minutes' where id = 'a2160000-0000-0000-0000-0000000000d1'$q$);
select pg_temp.try('second open checkout for one credential (expect 23505)',
  $q$insert into vault_checkouts (tenant_id, credential_id, requested_by, reason, window_minutes) values ('aaaaaaaa-2160-0000-0000-000000000001', 'a2160000-0000-0000-0000-0000000000c1', '11111111-2160-0000-0000-000000000001', 'Second fixture checkout', 30)$q$);
update vault_checkouts set status = 'approved', decided_by = '11111111-2160-0000-0000-000000000001', approved_until = now() + interval '30 minutes', revealed_at = now(), revealed_version = 1 where id = 'a2160000-0000-0000-0000-0000000000d1';
select pg_temp.try('reveal a second time (expect 23514)',
  $q$update vault_checkouts set revealed_at = now() + interval '1 minute' where id = 'a2160000-0000-0000-0000-0000000000d1'$q$);

set role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-2160-0000-0000-000000000001","role":"authenticated"}', true);
insert into check_results select 'X: own tenant''s credentials (expect 1)', count(*)::text from vault_credentials where name like 'Vault %216';
insert into check_results select 'X: tenant B''s credentials (expect 0)', count(*)::text from vault_credentials where tenant_id = 'bbbbbbbb-2160-0000-0000-000000000002';
select pg_temp.try('X: read stored passwords (expect 42501)', $q$select count(*) from vault_credential_versions$q$);
select pg_temp.try('X: insert a credential directly (expect 42501)',
  $q$insert into vault_credentials (tenant_id, name) values ('aaaaaaaa-2160-0000-0000-000000000001', 'Direct')$q$);
select pg_temp.try('X: change a checkout directly (expect 42501)',
  $q$update vault_checkouts set status = 'checked_in' where id = 'a2160000-0000-0000-0000-0000000000d1'$q$);
select set_config('request.jwt.claims', '{"sub":"11111111-2160-0000-0000-000000000002","role":"authenticated"}', true);
insert into check_results select 'Y (no vault permission): credentials (expect 0)', count(*)::text from vault_credentials;
insert into check_results select 'Y: own checkouts in tenant A (expect 1)', count(*)::text from vault_checkouts;
reset role;
select * from check_results;

-- Cleanup (second call):
-- delete from vault_credentials where tenant_id in ('aaaaaaaa-2160-0000-0000-000000000001', 'bbbbbbbb-2160-0000-0000-000000000002');
-- delete from accounts where tenant_id = 'bbbbbbbb-2160-0000-0000-000000000002';
-- delete from applications where tenant_id = 'bbbbbbbb-2160-0000-0000-000000000002';
-- delete from tenants where id in ('aaaaaaaa-2160-0000-0000-000000000001', 'bbbbbbbb-2160-0000-0000-000000000002');
-- delete from users where id in ('11111111-2160-0000-0000-000000000001', '11111111-2160-0000-0000-000000000002');
-- delete from auth.users where id in ('11111111-2160-0000-0000-000000000001', '11111111-2160-0000-0000-000000000002');
