-- Phase 61 (President 2026-12-16): "I click on it and then notification go away. Same thing for Admin."
--
-- A notification that is clicked (opened) leaves the bell for good, for parents, admins and staff.
-- It is not deleted: the row stays, marked read, with the time it was cleared, so the Behavior
-- page can still show that the parents opened their notice. The parents' Home feed keeps every
-- notice as their history; only the bell empties.
--
--   1. notifications.dismissed_at: when the person cleared it (null = still in the bell)
--   2. a fresh start: notices that were already read leave the bell today
--   3. a behavior "To check" alert leaves every admin's bell once the report is sent to the
--      parents or deleted (before, it was only marked read and stayed in the list)
--
-- No change to row security: people already update their own notifications (policy
-- notif_own_update, phase 2) and the app sets the new column the same way it sets is_read.
-- Safe to run more than once.

-- 1 ------------------------------------------------------------------------------------------
alter table public.notifications add column if not exists dismissed_at timestamptz;
create index if not exists notifications_open_by_recipient
  on public.notifications (recipient_id, created_at desc) where dismissed_at is null;

-- 2 ------------------------------------------------------------------------------------------
update public.notifications set dismissed_at = now() where is_read and dismissed_at is null;

-- 3 ------------------------------------------------------------------------------------------
create or replace function public.trg_behavior_alerts_done()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.approved_at is not null and old.approved_at is null)
     or (new.deleted_at is not null and old.deleted_at is null) then
    update public.notifications set is_read = true, dismissed_at = now()
     where link_path = '/admin/behavior?id=' || new.id and dismissed_at is null;
  end if;
  return null;
end; $$;
revoke all on function public.trg_behavior_alerts_done() from public, anon, authenticated;

drop trigger if exists behavior_alerts_done on public.behavior_reports;
create trigger behavior_alerts_done after update of approved_at, deleted_at on public.behavior_reports
  for each row execute function public.trg_behavior_alerts_done();

-- Check (one row):
select
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'notifications' and column_name = 'dismissed_at') as dismissed_column,
  (select count(*) from pg_trigger where tgname = 'behavior_alerts_done' and not tgisinternal)  as behavior_trigger,
  (select count(*) from public.notifications where dismissed_at is null)                    as still_in_bells,
  (select count(*) from public.notifications where is_read and dismissed_at is null)        as read_but_in_bell_should_be_0;
