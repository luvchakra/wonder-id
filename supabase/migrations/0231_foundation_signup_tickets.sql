-- Foundation — sign-up must come through WonderID's own sign-up page
-- (ID-27 follow-up, 28 Dec 2026). The robot check (0227) guards the sign-up
-- form, but Supabase's own /auth/v1/signup address stayed open to anyone
-- holding the public key, so a robot could skip the check by calling
-- Supabase directly.
--
-- The sign-up form, after its robot check, leaves a one-time ticket: the
-- SHA-256 of the lower-cased email, valid 10 minutes. Supabase's "before
-- user created" hook (public.hook_before_user_created) lets an email sign-up
-- through only if a fresh ticket for that address exists, and uses it up.
-- Google, Microsoft, LinkedIn and SSO sign-ups don't need one (their
-- provider stands behind them). Invitations and automation credentials use
-- the admin API, which never calls this hook.
--
-- Nothing changes until the hook is switched on in Supabase's auth settings
-- (hook_before_user_created_enabled, uri
-- pg-functions://postgres/public/hook_before_user_created). One step back:
-- set hook_before_user_created_enabled to false.
--
-- WonderID's own sign-up control, not an organization's data, so no
-- tenant_id. No email is stored, only its hash. Only the service role writes
-- tickets; only Supabase Auth reads and removes them.
--
-- Additive: one table and one function.

create table auth_signup_tickets (
  email_hash text primary key check (email_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null
);

create index auth_signup_tickets_expires_at_idx on auth_signup_tickets (expires_at);

alter table auth_signup_tickets enable row level security;

revoke all on table auth_signup_tickets from public, anon, authenticated;
grant select, insert, update, delete on table auth_signup_tickets to service_role;
grant select, delete on table auth_signup_tickets to supabase_auth_admin;

create policy auth_signup_tickets_auth_admin on auth_signup_tickets
  for all to supabase_auth_admin using (true) with check (true);

create function public.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  u jsonb := event -> 'user';
  provider text := coalesce(u -> 'app_metadata' ->> 'provider', 'email');
  email text := lower(trim(coalesce(u ->> 'email', '')));
  used int;
  refusal constant jsonb := jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'Create your account on the WonderID sign-up page.'));
begin
  if coalesce((u ->> 'is_anonymous')::boolean, false) then
    return refusal;
  end if;
  -- Google, Microsoft, LinkedIn, SSO and any other provider: allowed.
  if provider not in ('email', 'phone') then
    return '{}'::jsonb;
  end if;
  if provider = 'phone' or email = '' then
    return refusal;
  end if;

  delete from public.auth_signup_tickets where expires_at < now();
  delete from public.auth_signup_tickets
   where email_hash = encode(sha256(convert_to(email, 'UTF8')), 'hex');
  get diagnostics used = row_count;

  if used > 0 then
    return '{}'::jsonb;
  end if;
  return refusal;
end;
$$;

revoke execute on function public.hook_before_user_created(jsonb) from public, anon, authenticated;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;
grant usage on schema public to supabase_auth_admin;
