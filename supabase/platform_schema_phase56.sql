-- ================================================================
-- FALAH ACADEMY PLATFORM — Phase 56 (President 2026-12-09): Red Comet messages sorted in two
--
--   Every message Claude saves from Buzz is sorted at once:
--     action = 'reply'  needs action. Claude writes the reply draft at the same time, so the
--                       message arrives as "draft_ready": the President reads the draft, changes
--                       it if he wants, approves it, and Claude posts it in Buzz at the next session.
--     action = 'none'   no action needed (praise, a confirmation, a general reminder). It arrives
--                       as "no_reply"; the President can still move it to Needs action.
--   action_reason: one line from Claude saying why ("asks us to resend page 43").
--   action stays as Claude sorted it; the status says where the message is now. Older messages
--   (action null) stay "new" until Claude sorts them (scripts/redcomet-messages.py sort).
-- $0: two columns on the existing table. Run in dev AND prod. Re-runnable.
-- ================================================================

alter table public.redcomet_messages
  add column if not exists action        text,
  add column if not exists action_reason text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'redcomet_messages_action_chk') then
    alter table public.redcomet_messages add constraint redcomet_messages_action_chk check (action is null or action in ('reply', 'none'));
  end if;
end $$;
create index if not exists redcomet_messages_action on public.redcomet_messages (action);

-- check
select 'new columns' as item, count(*)::text as value from information_schema.columns
 where table_schema = 'public' and table_name = 'redcomet_messages' and column_name in ('action', 'action_reason')
union all select 'messages not sorted yet', count(*)::text from public.redcomet_messages where action is null and status = 'new';
