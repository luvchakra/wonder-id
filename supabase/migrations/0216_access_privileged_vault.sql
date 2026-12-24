-- Access Agent — ACCESS-P0-45: the privileged credential vault.
-- Owner: Access Agent. See docs/design/ownership-map.md before modifying.
--
-- Owner decisions of 2026-12-24 (CLAUDE.md §1 #7, #10 and §10 amended):
-- WonderID stores privileged passwords itself, and shows one only to a
-- person whose checkout a second person approved, once, within the approved
-- window. Every step is audited; a revealed password is due for rotation.
--
-- 1. vault_credentials: one stored privileged credential (an object: number,
--    provenance). Its password never lives here.
-- 2. vault_credential_versions: the encrypted passwords (AES-256-GCM,
--    encryptSecret), one row per rotation, append-only. RLS on with no
--    policies and no grants: only the server's service role reads them, and
--    only to reveal an approved checkout (modules/access-governance/vault.ts).
-- 3. vault_checkouts: request → approved or rejected by someone else →
--    revealed once → checked in, or expired at the end of its window.
-- 4. Permissions vault.read, vault.manage, vault.checkout, vault.approve.
--
-- Members read credentials and checkouts under RLS; every write goes
-- through the service after requirePermission(), with the tenant checked
-- on every row (§14). Additive only.

-- 1.
create table vault_credentials (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  ref bigint,
  name text not null check (length(btrim(name)) between 1 and 200),
  description text check (description is null or length(description) <= 1000),
  account_id uuid,
  rotation_days integer not null default 90 check (rotation_days between 1 and 365),
  checkout_minutes integer not null default 60 check (checkout_minutes between 5 and 480),
  status text not null default 'active' check (status in ('active', 'retired')),
  current_version integer not null default 0 check (current_version >= 0),
  last_rotated_at timestamptz,
  -- Set when a password is revealed; cleared by the next rotation.
  rotation_due boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  unique (id, tenant_id),
  foreign key (account_id, tenant_id) references accounts (id, tenant_id) on delete set null (account_id)
);

create index vault_credentials_account_id_tenant_id_fk_idx on vault_credentials (account_id, tenant_id);
create index vault_credentials_tenant_status_idx on vault_credentials (tenant_id, status, name);
-- One active vault entry per account.
create unique index vault_credentials_one_per_account on vault_credentials (tenant_id, account_id) where account_id is not null and status = 'active';

alter table vault_credentials enable row level security;
create policy vault_credentials_select on vault_credentials
  for select using (has_tenant_permission(tenant_id, 'vault.read'));
revoke insert, update, delete on vault_credentials from anon, authenticated;

-- 2.
create table vault_credential_versions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  credential_id uuid not null,
  version integer not null check (version >= 1),
  ciphertext text not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  unique (credential_id, version),
  foreign key (credential_id, tenant_id) references vault_credentials (id, tenant_id) on delete cascade
);

create index vault_credential_versions_credential_id_tenant_id_fk_idx on vault_credential_versions (credential_id, tenant_id);

alter table vault_credential_versions enable row level security;
revoke all on vault_credential_versions from anon, authenticated;

create function vault_credential_versions_append_only() returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'a stored password is never changed; rotate to add a new version' using errcode = '23514';
end;
$$;
revoke execute on function vault_credential_versions_append_only() from public, anon, authenticated;
create trigger vault_credential_versions_append_only before update on vault_credential_versions
  for each row execute function vault_credential_versions_append_only();

-- 3.
create table vault_checkouts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  ref bigint,
  credential_id uuid not null,
  requested_by uuid not null references users(id),
  reason text not null check (length(btrim(reason)) between 10 and 1000),
  window_minutes integer not null check (window_minutes between 5 and 480),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled', 'checked_in', 'expired')),
  decided_by uuid references users(id),
  decided_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 1000),
  approved_until timestamptz,
  revealed_at timestamptz,
  revealed_version integer,
  checked_in_at timestamptz,
  checked_in_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  unique (id, tenant_id),
  foreign key (credential_id, tenant_id) references vault_credentials (id, tenant_id) on delete cascade,
  -- Four-eyes (CLAUDE.md §18.4.2): whoever asked never decides.
  constraint vault_checkouts_four_eyes check (decided_by is null or decided_by <> requested_by),
  -- Decided rows name who decided; approved ones carry their window's end.
  constraint vault_checkouts_decided check (status in ('pending', 'cancelled') or decided_by is not null or status = 'expired'),
  constraint vault_checkouts_window check (status <> 'approved' or approved_until is not null),
  -- A password is revealed only within an approved checkout.
  constraint vault_checkouts_reveal check (revealed_at is null or (decided_by is not null and approved_until is not null and revealed_at <= approved_until))
);

create index vault_checkouts_credential_id_tenant_id_fk_idx on vault_checkouts (credential_id, tenant_id);
create index vault_checkouts_tenant_status_idx on vault_checkouts (tenant_id, status, created_at desc);
create index vault_checkouts_requested_by_idx on vault_checkouts (requested_by);
create index vault_checkouts_decided_by_idx on vault_checkouts (decided_by);
create index vault_checkouts_checked_in_by_idx on vault_checkouts (checked_in_by);
-- One open checkout per credential: exclusive use.
create unique index vault_checkouts_one_open on vault_checkouts (credential_id) where status in ('pending', 'approved');

-- A reveal happens once: its time and version never change.
create function vault_checkouts_reveal_once() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.revealed_at is not null and (new.revealed_at is distinct from old.revealed_at or new.revealed_version is distinct from old.revealed_version) then
    raise exception 'a checkout''s password is revealed once' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function vault_checkouts_reveal_once() from public, anon, authenticated;
create trigger vault_checkouts_reveal_once before update on vault_checkouts
  for each row execute function vault_checkouts_reveal_once();

alter table vault_checkouts enable row level security;
create policy vault_checkouts_select on vault_checkouts
  for select using (has_tenant_permission(tenant_id, 'vault.read') or (requested_by = auth.uid() and tenant_id in (select current_tenant_ids())));
revoke insert, update, delete on vault_checkouts from anon, authenticated;

-- Numbers and provenance for both objects (§19.10, §19.13).
do $$
declare
  t text;
begin
  foreach t in array array['vault_credentials', 'vault_checkouts'] loop
    if not exists (select 1 from pg_trigger where tgname = 'record_provenance' and tgrelid = ('public.' || t)::regclass) then
      execute format('create trigger record_provenance before insert or update on %I for each row execute function record_provenance()', t);
    end if;
  end loop;
end;
$$;

create unique index vault_credentials_ref_key on vault_credentials (tenant_id, ref);
create unique index vault_checkouts_ref_key on vault_checkouts (tenant_id, ref);
create trigger assign_object_ref before insert on vault_credentials for each row execute function assign_object_ref();
create trigger keep_object_ref before update of ref on vault_credentials for each row execute function keep_object_ref();
create trigger assign_object_ref before insert on vault_checkouts for each row execute function assign_object_ref();
create trigger keep_object_ref before update of ref on vault_checkouts for each row execute function keep_object_ref();
alter table vault_credentials alter column ref set not null;
alter table vault_checkouts alter column ref set not null;

-- 4.
insert into permissions (key, description, resource, action, module, label, sensitivity) values
  ('vault.read', 'See the vault''s privileged credentials and checkouts, never a password', 'vault_credentials', 'read', 'PROTECT', 'View the vault', 'sensitive'),
  ('vault.manage', 'Add, rotate and retire privileged credentials in the vault', 'vault_credentials', 'manage', 'PROTECT', 'Manage the vault', 'privileged'),
  ('vault.checkout', 'Ask to check out a privileged credential, and see its password once a second person approves', 'vault_checkouts', 'create', 'PROTECT', 'Check out credentials', 'privileged'),
  ('vault.approve', 'Approve or reject other people''s checkouts', 'vault_checkouts', 'approve', 'PROTECT', 'Approve checkouts', 'privileged')
on conflict (key) do nothing;

-- System roles change only by migration (0098's guard reads this setting).
set local wonderid.system_roles_change = 'allow';

insert into role_permissions (role_id, permission_id)
select r.id, p.id from roles r cross join permissions p
where r.tenant_id is null and (
  (r.name = 'TENANT_SUPER_ADMIN' and p.key in ('vault.read', 'vault.manage', 'vault.checkout', 'vault.approve'))
  or (r.name = 'SECURITY_ADMIN' and p.key in ('vault.read', 'vault.manage', 'vault.approve'))
  or (r.name = 'IAM_ADMIN' and p.key in ('vault.read', 'vault.checkout'))
  or (r.name = 'AUDITOR' and p.key = 'vault.read')
)
on conflict do nothing;
