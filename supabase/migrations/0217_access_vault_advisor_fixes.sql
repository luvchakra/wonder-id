-- Access Agent — ACCESS-P0-45 follow-up: Supabase performance advisors
-- after 0216 (2026-12-24). Owner: Access Agent.
--
-- 1. vault_credential_versions.tenant_id had no covering index for its
--    foreign key to tenants.
-- 2. vault_checkouts_select called auth.uid() per row; wrapped in a
--    sub-select so it is evaluated once per query. Same rule otherwise.
--
-- The security advisor's "RLS enabled, no policy" on
-- vault_credential_versions is by design: only the service role reads it
-- (listed in tests/architecture/tenant-rls.test.ts).

create index if not exists vault_credential_versions_tenant_id_idx on vault_credential_versions (tenant_id);

drop policy if exists vault_checkouts_select on vault_checkouts;
create policy vault_checkouts_select on vault_checkouts
  for select using (has_tenant_permission(tenant_id, 'vault.read') or (requested_by = (select auth.uid()) and tenant_id in (select current_tenant_ids())));
