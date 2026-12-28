-- Sign-up must come through WonderID's sign-up page (0231). Rollback-only:
-- run as a role that can switch to supabase_auth_admin, after 0231.
begin;

-- A ticket the sign-up form leaves (service role).
set local role service_role;
insert into public.auth_signup_tickets values (encode(sha256(convert_to('ada@example.com', 'UTF8')), 'hex'), now() + interval '10 minutes');
insert into public.auth_signup_tickets values (encode(sha256(convert_to('old@example.com', 'UTF8')), 'hex'), now() - interval '1 minute');
reset role;

-- Browsers' roles can't read or write tickets, or call the hook.
do $$ begin
  set local role anon;
  begin perform 1 from public.auth_signup_tickets; raise exception 'anon read tickets'; exception when insufficient_privilege then null; end;
  begin perform public.hook_before_user_created('{}'::jsonb); raise exception 'anon ran hook'; exception when insufficient_privilege then null; end;
  reset role;
  set local role authenticated;
  begin insert into public.auth_signup_tickets values (repeat('a', 64), now() + interval '1 hour'); raise exception 'authenticated wrote ticket'; exception when insufficient_privilege then null; end;
  reset role;
end $$;

set local role supabase_auth_admin;
do $$
declare r jsonb;
begin
  -- Email sign-up with a fresh ticket: allowed, and the ticket is used up.
  r := public.hook_before_user_created('{"user":{"email":"Ada@Example.com","app_metadata":{"provider":"email"}}}');
  if r <> '{}'::jsonb then raise exception 'ticketed sign-up refused: %', r; end if;
  r := public.hook_before_user_created('{"user":{"email":"ada@example.com","app_metadata":{"provider":"email"}}}');
  if r->'error'->>'http_code' <> '403' then raise exception 'ticket reused: %', r; end if;

  -- Direct to Supabase (no ticket), expired ticket, phone, anonymous: refused.
  r := public.hook_before_user_created('{"user":{"email":"bot@example.com","app_metadata":{"provider":"email"}}}');
  if r->'error'->>'http_code' <> '403' then raise exception 'direct sign-up allowed: %', r; end if;
  r := public.hook_before_user_created('{"user":{"email":"old@example.com","app_metadata":{"provider":"email"}}}');
  if r->'error'->>'http_code' <> '403' then raise exception 'expired ticket allowed: %', r; end if;
  r := public.hook_before_user_created('{"user":{"phone":"+15550100","app_metadata":{"provider":"phone"}}}');
  if r->'error'->>'http_code' <> '403' then raise exception 'phone allowed: %', r; end if;
  r := public.hook_before_user_created('{"user":{"is_anonymous":true,"app_metadata":{"provider":"anonymous"}}}');
  if r->'error'->>'http_code' <> '403' then raise exception 'anonymous allowed: %', r; end if;

  -- Google, Microsoft, LinkedIn and SSO: allowed without a ticket.
  r := public.hook_before_user_created('{"user":{"email":"g@example.com","app_metadata":{"provider":"google"}}}');
  if r <> '{}'::jsonb then raise exception 'google refused: %', r; end if;
  r := public.hook_before_user_created('{"user":{"email":"m@example.com","app_metadata":{"provider":"azure"}}}');
  if r <> '{}'::jsonb then raise exception 'microsoft refused: %', r; end if;
  r := public.hook_before_user_created('{"user":{"email":"l@example.com","app_metadata":{"provider":"linkedin_oidc"}}}');
  if r <> '{}'::jsonb then raise exception 'linkedin refused: %', r; end if;
  r := public.hook_before_user_created('{"user":{"email":"s@example.com","app_metadata":{"provider":"sso:1b2c"}}}');
  if r <> '{}'::jsonb then raise exception 'sso refused: %', r; end if;

  if exists (select 1 from public.auth_signup_tickets where expires_at < now()) then raise exception 'expired ticket kept'; end if;
  raise notice 'signup-tickets: all checks passed';
end $$;

rollback;
