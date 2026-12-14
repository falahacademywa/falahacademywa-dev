-- ================================================================
-- FALAH ACADEMY PLATFORM — Phase 60 (President 2026-12-13): behavior report check, simpler
--
--   "This is over complicated.... can we show it in disabled form... and option to edit.. with edit
--    admin or staff should see a popup to change.... Admin cannot change the teacher's comment or
--    time... Admin MUST ADD Comment before sending to Parents. Send to Parents will only come in
--    through popup not in this form."
--   Decisions the same evening: parents read ONLY the admin's comment (the teacher's words stay
--   inside the school); the admin may correct the behavior type (count and policy step follow);
--   the "What the school did" drop-down stays, next to the required comment.
--
--   1. New column behavior_reports.parent_note: the admin's comment for the parents. Reports already
--      sent keep what the parents saw (their teacher's words are copied into it once).
--   2. The teacher's words (details) can no longer be read by parent logins: column privileges
--      give authenticated users every column except details. The office reads them through
--      behavior_list() (now also returning parent_note).
--   3. behavior_update(p_id, p_kind, p_action, p_note) and behavior_approve(same) replace the old
--      versions: no words, no time. Send to parents refuses without a comment; after sending the
--      comment can be changed but not emptied.
--   4. The parents' e-mail gives the admin's comment instead of the teacher's words.
--
-- Run after phase 59. Safe to run again.
-- ================================================================

-- 1. the comment for the parents
alter table public.behavior_reports add column if not exists parent_note text;
update public.behavior_reports set parent_note = details where approved_at is not null and parent_note is null;

-- 2. the teacher's words stay inside the school
revoke select on public.behavior_reports from authenticated;
grant select (id, student_id, kind, occurred_at, school_year_id, grade_name, nth, policy_step, school_action, parent_note,
              reported_by, reporter_name, notified_at, parents_told, staff_told, approved_at, approved_by, approver_name,
              deleted_at, deleted_by, created_at, updated_at, updated_by)
  on public.behavior_reports to authenticated;

drop function if exists public.behavior_list();
create or replace function public.behavior_list()
returns table (id bigint, student_id uuid, first_name text, last_name text, grade_name text, kind text, details text,
               occurred_at timestamptz, nth int, policy_step text, school_action text, reporter_name text,
               parents_linked int, parents_told int, parents_read int, staff_told int,
               approved_at timestamptz, approver_name text, created_at timestamptz, updated_at timestamptz,
               parent_note text)
language sql stable security definer set search_path = public as $$
  select r.id, r.student_id, s.first_name, s.last_name, r.grade_name, r.kind, r.details, r.occurred_at, r.nth,
         r.policy_step, r.school_action, r.reporter_name,
         (select count(*)::int from public.parent_students ps
            join public.profiles p on p.id = ps.parent_id and not coalesce(p.suspended, false)
           where ps.student_id = r.student_id),
         r.parents_told,
         (select count(*)::int from public.notifications n
           where n.link_path = '/parent/progress?b=' || r.id and n.is_read),
         r.staff_told, r.approved_at, r.approver_name, r.created_at, r.updated_at, r.parent_note
    from public.behavior_reports r join public.students s on s.id = r.student_id
   where public.can_view('behavior') and r.deleted_at is null
   order by r.occurred_at desc, r.id desc
$$;
revoke execute on function public.behavior_list() from public, anon;
grant execute on function public.behavior_list() to authenticated;

-- 3. change (type, what the school did, comment) and send; the teacher's words and the time are fixed
drop function if exists public.behavior_approve(bigint, text, text, text, timestamptz);
drop function if exists public.behavior_update(bigint, text, text, text, timestamptz);

create or replace function public.behavior_update(p_id bigint, p_kind text, p_action text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare o record;
begin
  if not public.can_edit('behavior') then raise exception 'Only the Principal, an admin or the office can change a report.'; end if;
  select * into o from public.behavior_reports where id = p_id and deleted_at is null;
  if o.id is null then raise exception 'Report not found.'; end if;
  if p_kind is not null and p_kind not in ('bad_words', 'hitting', 'scaring', 'other') then raise exception 'Unknown behavior.'; end if;
  if p_note is not null and o.approved_at is not null and public.plain_text(p_note) = '' then
    raise exception 'The parents already have this report, so the comment for the parents cannot be empty.';
  end if;
  update public.behavior_reports
     set kind = coalesce(p_kind, kind),
         school_action = case when p_action is null then school_action else nullif(left(btrim(p_action), 300), '') end,
         parent_note = case when p_note is null then parent_note
                            when public.plain_text(p_note) = '' then null
                            else left(btrim(p_note), 8000) end,
         nth = case when coalesce(p_kind, kind) = 'other' then null else nth end,
         policy_step = case when coalesce(p_kind, kind) = 'other' then null else policy_step end,
         updated_by = auth.uid()
   where id = p_id;
  if coalesce(p_kind, o.kind) <> o.kind then
    perform public.behavior_renumber(o.student_id, o.kind, o.school_year_id);
  end if;
  perform public.behavior_renumber(o.student_id, coalesce(p_kind, o.kind), o.school_year_id);
end; $$;
revoke execute on function public.behavior_update(bigint, text, text, text) from public, anon;
grant execute on function public.behavior_update(bigint, text, text, text) to authenticated;

create or replace function public.behavior_approve(p_id bigint, p_kind text, p_action text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o record; n int;
begin
  if not public.can_edit('behavior') then raise exception 'Only the Principal, an admin or the office can send a report to the parents.'; end if;
  select * into o from public.behavior_reports where id = p_id and deleted_at is null for update;
  if o.id is null then raise exception 'Report not found.'; end if;
  if o.approved_at is not null then raise exception 'This report was already sent to the parents.'; end if;
  if public.plain_text(coalesce(p_note, o.parent_note)) = '' then
    raise exception 'Write a comment for the parents before sending.';
  end if;
  perform public.behavior_update(p_id, p_kind, p_action, p_note);
  n := public.behavior_tell_parents(p_id);
  return jsonb_build_object('parents_told', n);
end; $$;
revoke execute on function public.behavior_approve(bigint, text, text, text) from public, anon;
grant execute on function public.behavior_approve(bigint, text, text, text) to authenticated;

-- 4. the parents' notice: the admin's comment, never the teacher's words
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
         || coalesce(nullif(public.plain_text(r.parent_note), '') || chr(10) || chr(10), '')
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

-- check: the column, the parents' access to the teacher's words (must be false), the two new functions
select 'parent_note column' as check, count(*)::text as result from information_schema.columns
 where table_schema = 'public' and table_name = 'behavior_reports' and column_name = 'parent_note'
union all
select 'logins can read the teacher''s words', has_column_privilege('authenticated', 'public.behavior_reports', 'details', 'select')::text
union all
select 'logins can read the comment', has_column_privilege('authenticated', 'public.behavior_reports', 'parent_note', 'select')::text
union all
select 'new functions', count(*)::text from pg_proc
 where proname in ('behavior_update', 'behavior_approve') and pronamespace = 'public'::regnamespace and pronargs = 4
union all
select 'old functions left', count(*)::text from pg_proc
 where proname in ('behavior_update', 'behavior_approve') and pronamespace = 'public'::regnamespace and pronargs = 5;
