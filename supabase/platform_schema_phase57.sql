-- ================================================================
-- FALAH ACADEMY PLATFORM — Phase 57 (President 2026-12-11): two kinds of Needs action
--
--   "I want to break down Actions into two types: Instructions: to follow something.
--    Questions/homeworks from curriculum."
--   A message sorted as needs action (action = 'reply', phase 56) also gets a type:
--     action_type = 'instruction'  the teacher asks the school to follow something: resend a page,
--                                  fill in a log, upload a chart, answer about missing work.
--                                  Claude's draft is the Principal's reply saying what the school will do.
--     action_type = 'question'     a question or homework from the curriculum for the student
--                                  ("Which flowers do you like?", "What is regrouping?").
--                                  Claude's draft is in the child's voice with the child's own answer
--                                  left in [square brackets]: the portal will not approve it until
--                                  the office has asked the child and filled it in.
--   Null for no action needed and for messages not sorted yet; the office can change the type.
-- $0: one column on the existing table. Run in dev AND prod (after phase 56). Re-runnable.
-- ================================================================

alter table public.redcomet_messages add column if not exists action_type text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'redcomet_messages_action_type_chk') then
    alter table public.redcomet_messages add constraint redcomet_messages_action_type_chk
      check (action_type is null or action_type in ('instruction', 'question'));
  end if;
end $$;

-- check
select 'new column' as item, count(*)::text as value from information_schema.columns
 where table_schema = 'public' and table_name = 'redcomet_messages' and column_name = 'action_type'
union all select 'needs action without a type yet', count(*)::text from public.redcomet_messages where action = 'reply' and action_type is null;
