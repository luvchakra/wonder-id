-- Access Agent — ACCESS-P0-22 part 2: exceptions to access-combination
-- separation of duties (SoD), with an owner, a compensating control and an
-- expiry, decided by a second person.
-- Owner: Access Agent. See docs/design/ownership-map.md before modifying.
--
-- No new table: `policy_exceptions` is the canonical governance exception
-- model (ACCESS-P0-07, migration 0053). An SoD exception is a row with
-- scope_type 'access_combination': policy_id is the identity policy, scope_id
-- the rule (policy_rules.id) and identity_id the identity allowed to hold the
-- combination. It is requested (status 'pending', requested_by, owner_id) and
-- then approved (status 'active', approved_by = decided_by) or rejected
-- (status 'rejected', decided_by) by someone else, and may later be revoked.
--
-- Additive and backward compatible: existing rows are scope 'policy', status
-- 'active' or 'revoked', and keep approved_by; existing code always sets it.

alter table policy_exceptions drop constraint if exists policy_exceptions_scope_type_check;
alter table policy_exceptions add constraint policy_exceptions_scope_type_check
  check (scope_type in ('policy', 'attestation', 'certification', 'control_mapping', 'contract_requirement', 'access_combination'));

alter table policy_exceptions drop constraint if exists policy_exceptions_status_check;
alter table policy_exceptions add constraint policy_exceptions_status_check
  check (status in ('pending', 'active', 'rejected', 'revoked'));

-- A pending request has no approver yet.
alter table policy_exceptions alter column approved_by drop not null;

alter table policy_exceptions
  add column if not exists identity_id uuid,
  add column if not exists requested_by uuid references users(id),
  add column if not exists owner_id uuid references users(id),
  add column if not exists decided_by uuid references users(id),
  add column if not exists decided_at timestamptz,
  add column if not exists decision_note text,
  add column if not exists revoked_by uuid references users(id),
  add column if not exists revoked_at timestamptz;

-- Same-organization reference, like policy_id and agent_id (migration 0076).
alter table policy_exceptions add constraint policy_exceptions_identity_id_fkey
  foreign key (identity_id, tenant_id) references identities (id, tenant_id) on delete cascade;

create index if not exists policy_exceptions_identity_id_tenant_id_fk_idx on policy_exceptions (identity_id, tenant_id);
create index if not exists policy_exceptions_requested_by_idx on policy_exceptions (requested_by);
create index if not exists policy_exceptions_owner_id_idx on policy_exceptions (owner_id);
create index if not exists policy_exceptions_revoked_by_idx on policy_exceptions (revoked_by);
create index if not exists policy_exceptions_decided_by_idx on policy_exceptions (decided_by);

-- Approved and in-force rows need an approver; only a pending or rejected
-- request may have none.
alter table policy_exceptions add constraint policy_exceptions_approver_when_active
  check (status in ('pending', 'rejected') or approved_by is not null);

-- Four-eyes (CLAUDE.md §18.4.2): whoever asked never approves or decides.
alter table policy_exceptions add constraint policy_exceptions_four_eyes
  check (
    requested_by is null
    or ((approved_by is null or approved_by <> requested_by) and (decided_by is null or decided_by <> requested_by))
  );

-- An SoD exception names everything it covers, says how the risk is
-- controlled, and ends within a year.
alter table policy_exceptions add constraint policy_exceptions_access_combination_shape
  check (
    scope_type <> 'access_combination' or (
      policy_id is not null and scope_id is not null and identity_id is not null
      and requested_by is not null and owner_id is not null
      and expires_at is not null and expires_at <= created_at + interval '366 days'
      and compensating_control is not null and length(btrim(compensating_control)) >= 10
      and length(btrim(reason)) >= 10
    )
  );

-- One open (pending or active) exception per identity and rule.
create unique index if not exists policy_exceptions_one_open_access_combination
  on policy_exceptions (tenant_id, identity_id, scope_id)
  where scope_type = 'access_combination' and status in ('pending', 'active');

-- Members read their organization's exceptions (the existing select policy,
-- 0053). Members never write an SoD exception directly: requests, decisions
-- and revocations go through the service with the tenant checked on every
-- row (§14). The 0053 insert policy stays for the older policy-scoped path,
-- narrowed here so a member cannot insert an SoD exception, pending or not.
drop policy if exists policy_exceptions_insert on policy_exceptions;
create policy policy_exceptions_insert on policy_exceptions
  for insert with check (tenant_id in (select current_tenant_ids()) and scope_type <> 'access_combination');
