-- Foundation — "Coming soon" for sign-up and sign-in, a waitlist, and pilot
-- invitations (owner requests, 28 Dec 2026: "show coming soon for signup and
-- sign in for users, grey out the buttons, give option in platform admin to
-- enable them back. only for platform admin keep option open to login and
-- use it as user or admin"; "also add an easy option to join the
-- waitlist"; "give admin option to create invite links for pilot users,
-- which should allow them to sign-up normally as pilot users").
--
-- platform_access_settings: one row (id = true), set at Platform admin ›
-- Sign-up and sign-in (lib/auth/accessGate.ts). No row means both open, the
-- behaviour from before, so applying this migration changes nothing by
-- itself.
--   sign_up_open = false: sign-up shows "Coming soon" and the app refuses
--     it, except through a pilot invitation. No sign-up ticket is left, so
--     Supabase's "before user created" hook (0231) refuses email sign-ups
--     made directly against Supabase; a new Google, Microsoft or SSO account
--     without an invitation is removed again at the callback.
--   sign_in_open = false: sign-in shows "Coming soon"; anyone but a
--     platform administrator or a pilot user is signed straight back out.
--     Sessions already open are left as they are.
--
-- WonderID's own vendor records, not an organization's data, so no
-- tenant_id. RLS on with no client policy: only the service role reads or
-- writes them. The WonderApps portal's read-only role gets nothing.
--
-- Additive: four new tables and one function.

create table platform_access_settings (
  id boolean primary key default true check (id),
  sign_up_open boolean not null default true,
  sign_in_open boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid
);

alter table platform_access_settings enable row level security;
revoke all on platform_access_settings from public, anon, authenticated;
grant select, insert, update on platform_access_settings to service_role;

create table waitlist_signups (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(btrim(email)) and char_length(email) between 3 and 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  created_at timestamptz not null default now()
);

create index waitlist_signups_created_at_idx on waitlist_signups (created_at desc);

alter table waitlist_signups enable row level security;
revoke all on waitlist_signups from public, anon, authenticated;
grant select, insert, delete on waitlist_signups to service_role;

-- Pilot invitations: a platform administrator makes a link
-- (/sign-up/pilot/<token>); whoever opens it may sign up while sign-up is
-- "Coming soon", by email, Google or SSO, and becomes a pilot user, who may
-- also sign in while sign-in is "Coming soon". Only the token's SHA-256 is
-- stored; the link is shown once. A link can be switched off, and can have
-- a use limit and an end time.
create table pilot_invite_links (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  label text not null check (char_length(label) between 1 and 80),
  max_uses int check (max_uses is null or max_uses between 1 and 10000),
  uses int not null default 0 check (uses >= 0),
  expires_at timestamptz,
  disabled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid
);

create index pilot_invite_links_created_at_idx on pilot_invite_links (created_at desc);

create table pilot_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  invite_id uuid references pilot_invite_links(id) on delete set null,
  created_at timestamptz not null default now()
);

create index pilot_users_invite_id_idx on pilot_users (invite_id);
create index pilot_users_created_at_idx on pilot_users (created_at desc);

alter table pilot_invite_links enable row level security;
alter table pilot_users enable row level security;
revoke all on pilot_invite_links, pilot_users from public, anon, authenticated;
grant select, insert, update on pilot_invite_links to service_role;
grant select, insert, delete on pilot_users to service_role;

do $$
declare
  t text;
begin
  foreach t in array array['platform_access_settings', 'pilot_invite_links'] loop
    if not exists (select 1 from pg_trigger where tgname = 'record_provenance' and tgrelid = ('public.' || t)::regclass) then
      execute format('create trigger record_provenance before insert or update on %I for each row execute function record_provenance()', t);
    end if;
  end loop;
end;
$$;

-- Uses one place on a link that is on, not past its end and not used up,
-- and marks the account a pilot user, in one statement so two sign-ups
-- can't both take the last place. An account that is already a pilot user
-- uses no place. True when the account is (now) a pilot user.
create function public.redeem_pilot_invite(p_token_hash text, p_user_id uuid)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  link uuid;
begin
  if exists (select 1 from public.pilot_users where user_id = p_user_id) then
    return true;
  end if;
  update public.pilot_invite_links
     set uses = uses + 1, updated_at = now()
   where token_hash = p_token_hash
     and disabled_at is null
     and (expires_at is null or expires_at > now())
     and (max_uses is null or uses < max_uses)
  returning id into link;
  if link is null then
    return false;
  end if;
  insert into public.pilot_users (user_id, invite_id) values (p_user_id, link) on conflict (user_id) do nothing;
  return true;
end;
$$;

revoke execute on function public.redeem_pilot_invite(text, uuid) from public, anon, authenticated;
grant execute on function public.redeem_pilot_invite(text, uuid) to service_role;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'wonderapps_dashboard') then
    execute 'revoke all on waitlist_signups from wonderapps_dashboard';
    execute 'revoke all on platform_access_settings from wonderapps_dashboard';
    execute 'revoke all on pilot_invite_links from wonderapps_dashboard';
    execute 'revoke all on pilot_users from wonderapps_dashboard';
  end if;
end;
$$;

