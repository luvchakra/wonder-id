-- Foundation — Feedback / complaints (owner request, 29 Dec 2026, for every
-- WonderApps app: "make it feedback/complaints ... add an option for
-- complaints ... once that is submitted, whether it's feedback or complaint
-- or whatever, create a ticket in the system").
--
-- customer_feedback keeps every submission from the /feedback form, so none
-- is lost whatever happens to the later hand-over to the WonderApps ticket
-- system (a separate change, from WonderApps' spec).
--   kind: feedback or complaint.
--   email: who to answer. Signed in, the account's own address (taken from
--     the session, never the form); signed out, what the person typed.
--   user_id: the signed-in account, if any. Plain uuid, no foreign key, so
--     deleting an account never blocks on it.
--   page: the WonderID page the form was opened from, if any.
--   number: the short key in the console's URL (§19.13), one sequence,
--     since these are WonderID's own records, not an organization's.
--
-- The hand-over (WonderApps customer-tickets spec v1): `ticket` is the
-- portal's ticket number once it accepted the message; `handover_stopped_at`
-- is set when WonderID stops trying (refused as malformed, or seven days
-- without success). Rows to try again: no ticket, not stopped, not forgotten.
-- When the person's account is deleted, the message and address are
-- removed (`forgotten_at`), and the portal is told to forget its copy;
-- `forget_sent_at` records when it confirmed.
--
-- WonderID's own vendor records, not an organization's data, so no
-- tenant_id. RLS on with no client policy: only the service role reads or
-- writes it. The WonderApps portal's read-only role gets nothing.
--
-- Additive: one new table.

create table customer_feedback (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('feedback', 'complaint')),
  message text not null check (char_length(btrim(message)) between 1 and 4000),
  email text check (email is null or (email = lower(btrim(email)) and char_length(email) between 3 and 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')),
  user_id uuid,
  page text check (page is null or (char_length(page) <= 200 and page like '/%')),
  number bigint generated always as identity unique,
  created_at timestamptz not null default now(),
  ticket text check (ticket is null or char_length(ticket) between 1 and 40),
  handed_over_at timestamptz,
  handover_stopped_at timestamptz,
  forgotten_at timestamptz,
  forget_sent_at timestamptz,
  check (email is not null or user_id is not null)
);

create index customer_feedback_created_at_idx on customer_feedback (created_at desc);
create index customer_feedback_user_id_idx on customer_feedback (user_id) where user_id is not null;
-- The daily retry's two queues.
create index customer_feedback_handover_due_idx on customer_feedback (created_at) where ticket is null and handover_stopped_at is null and forgotten_at is null;
create index customer_feedback_forget_due_idx on customer_feedback (forgotten_at) where forgotten_at is not null and forget_sent_at is null and ticket is not null;

alter table customer_feedback enable row level security;
revoke all on customer_feedback from public, anon, authenticated;
grant select, insert, update on customer_feedback to service_role;
