-- "Coming soon", the waitlist and pilot invitations (0234). Rollback-only:
-- run as a role that can switch to service_role, anon and authenticated.
begin;

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000a001', 'pilot-one@example.test'),
  ('00000000-0000-4000-8000-00000000a002', 'pilot-two@example.test'),
  ('00000000-0000-4000-8000-00000000a003', 'pilot-three@example.test');

-- Browsers' roles can't read or write any of it, or redeem an invitation.
do $$
declare t text;
begin
  foreach t in array array['platform_access_settings', 'waitlist_signups', 'pilot_invite_links', 'pilot_users'] loop
    if has_table_privilege('anon', 'public.' || t, 'select') or has_table_privilege('authenticated', 'public.' || t, 'select')
       or has_table_privilege('anon', 'public.' || t, 'insert') or has_table_privilege('authenticated', 'public.' || t, 'insert') then
      raise exception '% is open to a browser role', t;
    end if;
    -- The WonderApps portal's read-only role, where it exists, gets nothing.
    if exists (select 1 from pg_roles where rolname = 'wonderapps_dashboard') and has_table_privilege('wonderapps_dashboard', 'public.' || t, 'select') then
      raise exception 'the portal role can read %', t;
    end if;
  end loop;
  if has_function_privilege('anon', 'public.redeem_pilot_invite(text, uuid)', 'execute') or has_function_privilege('authenticated', 'public.redeem_pilot_invite(text, uuid)', 'execute') then
    raise exception 'a browser role can redeem an invitation';
  end if;
end $$;

set local role service_role;
insert into public.pilot_invite_links (token_hash, label, max_uses) values (repeat('1', 64), 'one use', 1);
insert into public.pilot_invite_links (token_hash, label, expires_at) values (repeat('2', 64), 'ended', now() - interval '1 minute');
insert into public.pilot_invite_links (token_hash, label, disabled_at) values (repeat('3', 64), 'switched off', now());
insert into public.pilot_invite_links (token_hash, label) values (repeat('4', 64), 'open');
insert into public.waitlist_signups (email) values ('ada@example.test');

do $$
begin
  -- A usable link: the account becomes a pilot user, using one place.
  if not public.redeem_pilot_invite(repeat('1', 64), '00000000-0000-4000-8000-00000000a001') then raise exception 'usable link refused'; end if;
  if (select uses from public.pilot_invite_links where label = 'one use') <> 1 then raise exception 'use not counted'; end if;
  -- The same account again: still a pilot user, no extra place used.
  if not public.redeem_pilot_invite(repeat('1', 64), '00000000-0000-4000-8000-00000000a001') then raise exception 'pilot user refused again'; end if;
  if (select uses from public.pilot_invite_links where label = 'one use') <> 1 then raise exception 'second use counted'; end if;
  -- Used up, ended, switched off, unknown: refused, and nobody is marked.
  if public.redeem_pilot_invite(repeat('1', 64), '00000000-0000-4000-8000-00000000a002') then raise exception 'used-up link allowed'; end if;
  if public.redeem_pilot_invite(repeat('2', 64), '00000000-0000-4000-8000-00000000a002') then raise exception 'ended link allowed'; end if;
  if public.redeem_pilot_invite(repeat('3', 64), '00000000-0000-4000-8000-00000000a002') then raise exception 'switched-off link allowed'; end if;
  if public.redeem_pilot_invite(repeat('9', 64), '00000000-0000-4000-8000-00000000a002') then raise exception 'unknown link allowed'; end if;
  if exists (select 1 from public.pilot_users where user_id = '00000000-0000-4000-8000-00000000a002') then raise exception 'refused account marked'; end if;
  -- A link with no limit keeps working.
  if not public.redeem_pilot_invite(repeat('4', 64), '00000000-0000-4000-8000-00000000a003') then raise exception 'open link refused'; end if;
  -- The waitlist keeps one row per address and refuses what isn't an address.
  begin insert into public.waitlist_signups (email) values ('ada@example.test'); raise exception 'duplicate address kept'; exception when unique_violation then null; end;
  begin insert into public.waitlist_signups (email) values ('Not An Address'); raise exception 'bad address kept'; exception when check_violation then null; end;
  raise notice 'access-gate: all checks passed';
end $$;

rollback;
