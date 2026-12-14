-- ================================================================
-- FALAH ACADEMY PLATFORM — Phase 59 (President 2026-12-13): the time of a behavior report is fixed
--
--   1. "Admin should not be allowed to change the timing.. Admin can cancel or delete but not change
--      the timing": behavior_update() (used by "Save, don't send yet", "Send to parents" and Edit)
--      refuses any new time. The time stays the moment the teacher (or the office) pressed Send.
--      The office page no longer shows a time box. Delete is unchanged.
--   2. "Parents should see original time when Teacher reported it": the parents' bell / phone notice
--      now says the time and day, e.g. "Bad words at 9:48 PM on Sun, Dec 13, 2nd time this school
--      year. See Progress → Behavior." (the bell's own time is when it was sent to the parents,
--      which can be later). The e-mail already gave the day and time; the Progress card shows it.
--
-- Run after phase 58. Safe to run again.
-- ================================================================

create or replace function public.behavior_update(p_id bigint, p_kind text, p_details text, p_action text, p_when timestamptz default null)
returns void language plpgsql security definer set search_path = public as $$
declare o record;
begin
  if not public.can_edit('behavior') then raise exception 'Only the Principal, an admin or the office can change a report.'; end if;
  select * into o from public.behavior_reports where id = p_id and deleted_at is null;
  if o.id is null then raise exception 'Report not found.'; end if;
  if p_kind is not null and p_kind not in ('bad_words', 'hitting', 'scaring', 'other') then raise exception 'Unknown behavior.'; end if;
  if p_details is not null and public.plain_text(p_details) = '' then raise exception 'The report needs a few words.'; end if;
  -- the time is the moment the report was sent; nobody changes it (p_when stays in the signature
  -- so an older page that still sends it gets this message rather than "function not found")
  if p_when is not null and p_when is distinct from o.occurred_at then
    raise exception 'The time of a report cannot be changed. It is the time the teacher sent it.';
  end if;
  update public.behavior_reports
     set kind = coalesce(p_kind, kind),
         details = coalesce(left(btrim(p_details), 8000), details),
         school_action = case when p_action is null then school_action else nullif(left(btrim(p_action), 300), '') end,
         nth = case when coalesce(p_kind, kind) = 'other' then null else nth end,
         policy_step = case when coalesce(p_kind, kind) = 'other' then null else policy_step end,
         updated_by = auth.uid()
   where id = p_id;
  if coalesce(p_kind, o.kind) <> o.kind then
    perform public.behavior_renumber(o.student_id, o.kind, o.school_year_id);
  end if;
  perform public.behavior_renumber(o.student_id, coalesce(p_kind, o.kind), o.school_year_id);
end; $$;
revoke execute on function public.behavior_update(bigint, text, text, text, timestamptz) from public, anon;
grant execute on function public.behavior_update(bigint, text, text, text, timestamptz) to authenticated;

create or replace function public.behavior_tell_parents(p_id bigint)
returns int language plpgsql security definer set search_path = public as $$
declare
  r record; fname text; lbl text; whenx text; p_title text; p_short text; p_mail text; x record; nid bigint; n int := 0;
begin
  select * into r from public.behavior_reports where id = p_id and deleted_at is null;
  if r.id is null then raise exception 'Report not found.'; end if;
  select s.first_name into fname from public.students s where s.id = r.student_id;
  lbl := public.behavior_kind_label(r.kind);
  whenx := to_char(r.occurred_at at time zone 'America/Los_Angeles', 'FMDay, Mon FMDD "at" FMHH12:MI AM');

  p_title := 'Behavior notice: ' || fname;
  p_short := lbl || ' at ' || to_char(r.occurred_at at time zone 'America/Los_Angeles', 'FMHH12:MI AM "on" Dy, Mon FMDD')
          || coalesce(', ' || public.behavior_ordinal(r.nth) || ' time this school year', '') || '. See Progress → Behavior.';
  p_mail := 'The school recorded a behavior notice for ' || fname || ' on ' || whenx || ': ' || lower(lbl) || '.' || chr(10) || chr(10)
         || '"' || public.plain_text(r.details) || '"' || chr(10) || chr(10)
         || case when r.nth is not null then 'This is the ' || public.behavior_ordinal(r.nth) || ' time this school year. '
                 || 'Under the school''s behavior policy: ' || r.policy_step || chr(10) || chr(10) else '' end
         || case
              when r.school_action is not null then 'What the school did: ' || r.school_action || '.'
              when r.policy_step is null then 'The Principal will follow up with you if anything more is needed.'
              when r.policy_step ~* '(called|sent home|suspend)' then 'The school will call you.'
              else 'Please talk with ' || fname || ' about it at home.' end || chr(10) || chr(10)
         || 'You can see every notice in the Family Portal: Progress → Behavior.' || chr(10) || chr(10)
         || 'Warm regards,' || chr(10) || 'Muneeb Abbasi' || chr(10) || 'Principal, Falah Academy';
  for x in select p.id, p.email, p.full_name from public.parent_students ps
             join public.profiles p on p.id = ps.parent_id and not coalesce(p.suspended, false)
            where ps.student_id = r.student_id loop
    insert into public.notifications (recipient_id, title, message, priority, link_path, emailed)
    values (x.id, p_title, p_short, 'important', '/parent/progress?b=' || p_id, false) returning id into nid;
    if public.email_now(x.email, x.full_name, p_title || ' — ' || to_char(r.occurred_at at time zone 'America/Los_Angeles', 'Dy Mon FMDD'), p_mail) then
      update public.notifications set emailed = true where id = nid;
    end if;
    n := n + 1;
  end loop;

  update public.behavior_reports
     set parents_told = n, approved_at = now(), approved_by = auth.uid(), approver_name = public.behavior_me()
   where id = p_id;
  -- the "to check" alerts are done: clear them from the other admins' and office bells
  update public.notifications set is_read = true where link_path = '/admin/behavior?id=' || p_id and not is_read;
  return n;
end; $$;
revoke execute on function public.behavior_tell_parents(bigint) from public, anon, authenticated;

-- check: both functions are there, and the notice wording for a sample time
select 'functions' as check, count(*)::text as result from pg_proc
 where proname in ('behavior_update', 'behavior_tell_parents') and pronamespace = 'public'::regnamespace
union all
select 'notice wording', 'Bad words at ' || to_char(timestamptz '2026-12-14 05:48:48+00' at time zone 'America/Los_Angeles', 'FMHH12:MI AM "on" Dy, Mon FMDD') || ', 2nd time this school year.';
