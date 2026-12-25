-- Drop a duplicate index found by the schema comparison (ID-12, 2026-12-25).
--
-- Production has access_fulfilment_tasks_connector_integration_idx
-- (connector_integration_id, where not null), added by hand (history entry
-- 0129b) and never in this repository. 0129 already covers the foreign key
-- with access_fulfilment_tasks_connector_integration_fk_idx
-- (connector_integration_id, tenant_id, same condition), so the extra index
-- only costs writes. A database built from the migrations never had it.
drop index if exists public.access_fulfilment_tasks_connector_integration_idx;
