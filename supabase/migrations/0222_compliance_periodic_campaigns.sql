-- Compliance Agent — periodic campaigns repeat (gap 8 of the 24 Dec 2026
-- review). A template with a periodic cadence may repeat every 1, 3, 6 or
-- 12 months. The daily compliance job (/api/cron/compliance-escalate-overdue)
-- launches each template whose next_launch_at has passed, and moves
-- next_launch_at on by its period before it launches, so two runs never
-- start the same repeat twice.
--
-- Additive: two nullable columns, one check, one partial index. Existing
-- templates keep repeat_every_months null and never repeat (their earlier
-- behaviour). RLS is unchanged; writes still go through the Compliance
-- service, filtered by tenant.

alter table certification_campaign_templates
  add column repeat_every_months smallint check (repeat_every_months is null or repeat_every_months in (1, 3, 6, 12)),
  add column next_launch_at timestamptz,
  add constraint certification_campaign_templates_repeat_check check (
    (repeat_every_months is null and next_launch_at is null)
    or (repeat_every_months is not null and next_launch_at is not null and cadence = 'periodic' and campaign_type <> 'event_based')
  );

-- The daily job's lookup: live repeating templates by due time.
create index certification_campaign_templates_repeat_due_idx on certification_campaign_templates (next_launch_at)
  where repeat_every_months is not null and archived_at is null;
