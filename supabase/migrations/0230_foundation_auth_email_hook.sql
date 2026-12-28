-- 0230 — Foundation: Supabase Auth's Send Email Hook as a database function.
--
-- Supabase gives the Send Email Hook 5 seconds. Called over HTTP, WonderID's
-- route took 3.3 s cold and 2.5 s warm (28 Dec 2026: a function cold start
-- plus a capped SMTP wait), too close to the limit. As a database function,
-- the hook answers Supabase at once: it signs the same event exactly as
-- Supabase's HTTP hook does (Standard Webhooks, HMAC-SHA256 over
-- "id.timestamp.body") and queues it with pg_net for /api/auth/email-hook,
-- which verifies, builds and sends it as before and records any failure in
-- platform_audit_logs (auth_email.not_sent). Pattern from Wonder Creator.
--
-- The signing secret lives in Supabase Vault as 'auth_email_hook_secret'
-- (never in source control) and equals Vercel's SEND_EMAIL_HOOK_SECRET.
-- Switching Supabase to this function, and back to the HTTP hook, is a
-- setting (hook_send_email_uri), not part of this migration.

create extension if not exists pg_net;

create or replace function public.auth_send_email_hook(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  secret text;
  signing_key bytea;
  msg_id text;
  ts text;
  signature text;
begin
  select ds.decrypted_secret into secret
  from vault.decrypted_secrets ds
  where ds.name = 'auth_email_hook_secret'
  limit 1;

  if secret is null or secret = '' then
    return jsonb_build_object('error', jsonb_build_object('http_code', 503, 'message', 'The email hook is not set up.'));
  end if;

  signing_key := decode(regexp_replace(split_part(secret, '|', 1), '^(v1,)?(whsec_)?', ''), 'base64');
  msg_id := 'msg_' || replace(gen_random_uuid()::text, '-', '');
  ts := floor(extract(epoch from clock_timestamp()))::bigint::text;
  -- pg_net sends a jsonb body as body::text, so sign exactly that text.
  signature := encode(extensions.hmac(convert_to(msg_id || '.' || ts || '.' || event::text, 'UTF8'), signing_key, 'sha256'), 'base64');

  perform net.http_post(
    url := 'https://id.wonderapps.biz/api/auth/email-hook',
    body := event,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'webhook-id', msg_id,
      'webhook-timestamp', ts,
      'webhook-signature', 'v1,' || signature
    ),
    timeout_milliseconds := 30000
  );

  return '{}'::jsonb;
end;
$$;

revoke all on function public.auth_send_email_hook(jsonb) from public, anon, authenticated;
grant execute on function public.auth_send_email_hook(jsonb) to supabase_auth_admin;
