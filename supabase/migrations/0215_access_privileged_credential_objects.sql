-- Access Agent — ACCESS-P0-44: privileged credentials from PAM vaults.
-- Owner: Integration Agent owns integration_objects and connector_files;
-- this migration only widens their allowed families, recorded in both
-- modules' audit logs. See docs/design/ownership-map.md.
--
-- A PAM connection (CyberArk, or a CSV export from any vault) stores each
-- vaulted account as an integration object of the family 'credential':
-- the account it protects and when the vault last rotated, verified and
-- released it. Never the password or key itself (CLAUDE.md §1 #10, §10 #7).
-- Access reads them to check that every privileged account is vaulted and
-- rotated. RLS and policies are unchanged; no new table.
--
-- Additive only: the allowed values grow by one.

alter table integration_objects drop constraint integration_objects_object_type_check;
alter table integration_objects add constraint integration_objects_object_type_check check (object_type in (
  'identity', 'account', 'application', 'entitlement', 'access_grant', 'policy', 'activity',
  'mcp_server', 'mcp_tool', 'mcp_resource', 'member', 'credential'
));

alter table connector_files drop constraint connector_files_kind_check;
alter table connector_files add constraint connector_files_kind_check check (kind in (
  'identity', 'account', 'entitlement', 'access_grant', 'application', 'policy', 'member', 'credential'
));
