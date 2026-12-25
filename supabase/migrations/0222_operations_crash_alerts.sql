-- Applied to the live database on 2026-12-24 as "0219_operations_crash_alerts"
-- (version 20261224160331); renumbered 0222 in the repository because main
-- took 0219 (and other threads 0220 and 0221). Do not apply again.
--
-- Operations Agent — crash alerts by email (ticket HUB-03, owner request
-- 2026-12-24: free crash alerts by email, as his other apps have).
--
-- When a production request crashes, instrumentation.ts asks
-- claim_crash_alert() whether this crash has already been emailed in the
-- last day. One row per distinct crash (a hash of the error's type, its
-- message with ids and numbers taken out, and where in the code it was
-- thrown). The row holds no message, request data or tenant: only the hash,
-- the error's type name, the route pattern (e.g. /access/requests/[id]) and
-- counts. It is WonderID's own operational record, not an organization's
-- data, so it has no tenant_id. No client policy: only the service role
-- reads or writes it, from modules/operations/crashAlerts.ts.
--
-- Additive: one new table and one function.

create table platform_crash_alerts (
  fingerprint text primary key check (fingerprint ~ '^[0-9a-f]{64}$'),
  error_name text not null check (char_length(error_name) between 1 and 200),
  route_path text not null check (char_length(route_path) <= 500),
  occurrences bigint not null default 1,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  last_alerted_at timestamptz not null default now()
);

alter table platform_crash_alerts enable row level security;
revoke all on platform_crash_alerts from anon, authenticated;

-- Count this crash and say whether to email about it: yes the first time,
-- then again only once the last email is older than p_window_minutes.
-- One statement, so two servers crashing at once send one email.
create function claim_crash_alert(p_fingerprint text, p_error_name text, p_route_path text, p_window_minutes integer)
returns table (alert boolean, occurrences bigint)
language sql
security invoker
set search_path = public
as $$
  insert into platform_crash_alerts as a (fingerprint, error_name, route_path)
  values (p_fingerprint, left(p_error_name, 200), left(p_route_path, 500))
  on conflict (fingerprint) do update set
    occurrences = a.occurrences + 1,
    last_seen_at = now(),
    last_alerted_at = case
      when a.last_alerted_at < now() - make_interval(mins => greatest(p_window_minutes, 1)) then now()
      else a.last_alerted_at
    end
  returning a.last_alerted_at = now(), a.occurrences;
$$;

revoke execute on function claim_crash_alert(text, text, text, integer) from public, anon, authenticated;
grant execute on function claim_crash_alert(text, text, text, integer) to service_role;
