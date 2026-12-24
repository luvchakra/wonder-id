-- Operations Agent — WonderID's own outgoing mail server (owner request,
-- 2026-12-24: "use godaddy email", "smtp config should be in platform admin
-- page"). A platform administrator sets it in the vendor console
-- (/platform-admin/email). An organization without its own mail server
-- (tenant_smtp_settings, 0208) sends its e-mail (notifications, invitations)
-- through this one; so do WonderID's own messages (sign-up and password
-- e-mails).
--
-- One row (id = true). The password is encrypted by the application
-- (AES-256-GCM, lib/security/encryptSecret.ts) and is never returned to a
-- browser. It is WonderID's own vendor setting, not an organization's data,
-- so it has no tenant_id. No client policy: only the service role reads or
-- writes it, from modules/operations/platformSmtp.ts (same pattern as
-- platform_careers_connection, 0210).
--
-- Additive: one new table.

create table platform_smtp_settings (
  id boolean primary key default true check (id),
  host text not null check (char_length(host) between 1 and 253),
  port integer not null check (port between 1 and 65535),
  security text not null check (security in ('ssl', 'starttls')),
  username text check (username is null or char_length(username) between 1 and 320),
  encrypted_password text,
  from_email text not null check (char_length(from_email) between 3 and 320),
  from_name text check (from_name is null or char_length(from_name) <= 120),
  last_test_at timestamptz,
  last_test_ok boolean,
  last_test_error text check (last_test_error is null or char_length(last_test_error) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid
);

alter table platform_smtp_settings enable row level security;
revoke all on platform_smtp_settings from anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['platform_smtp_settings'] loop
    if not exists (select 1 from pg_trigger where tgname = 'record_provenance' and tgrelid = ('public.' || t)::regclass) then
      execute format('create trigger record_provenance before insert or update on %I for each row execute function record_provenance()', t);
    end if;
  end loop;
end;
$$;
