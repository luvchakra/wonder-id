-- Policies are listed newest first per organization (listPolicies); index
-- the order so the capped list reads only the rows it returns (§15.1 rule 7).
create index if not exists policies_tenant_created_idx on policies (tenant_id, created_at desc);
