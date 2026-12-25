-- Foundation — the sign-up robot check's keys in the vendor console (owner
-- request, 2026-12-25: "instead of vercel can we have this setting in
-- platform admin page"). A platform administrator saves the Cloudflare
-- Turnstile site key and secret key at /platform-admin/robot-check, then
-- turns the check on only after a real widget token has been confirmed with
-- the secret, so a wrong key can never lock people out of sign-up.
--
-- One row (id = true). The secret key is encrypted by the application
-- (AES-256-GCM, lib/security/encryptSecret.ts) and never returned to a
-- browser. WonderID's own vendor setting, not an organization's data, so no
-- tenant_id. No client policy: only the service role reads or writes it,
-- from lib/security/turnstile.ts (same pattern as platform_smtp_settings,
-- 0218).
--
-- Additive: one new table.

create table platform_turnstile_settings (
  id boolean primary key default true check (id),
  site_key text not null check (char_length(site_key) between 1 and 200),
  encrypted_secret text not null,
  enabled boolean not null default false,
  last_check_at timestamptz,
  last_check_ok boolean,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid
);

alter table platform_turnstile_settings enable row level security;
revoke all on platform_turnstile_settings from anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['platform_turnstile_settings'] loop
    if not exists (select 1 from pg_trigger where tgname = 'record_provenance' and tgrelid = ('public.' || t)::regclass) then
      execute format('create trigger record_provenance before insert or update on %I for each row execute function record_provenance()', t);
    end if;
  end loop;
end;
$$;
