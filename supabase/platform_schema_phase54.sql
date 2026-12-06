-- ================================================================
-- FALAH ACADEMY PLATFORM — Phase 54 (President 2026-12-06): Behavior reports
--
-- Student Behavior and Discipline Policy v13 (in effect Mon Dec 7, 2026; the step tables are the same since v11). Simplified design
-- the President chose on 2026-12-06 (docs/design/behavior/simple in the hub):
--   * A teacher taps ⚑ next to a child in the teacher app, picks one of four (bad words,
--     hitting, scaring others with words, something else), writes a sentence and presses Send.
--     The Principal, the office (staff with the Behavior module) and admins can record too.
--   * The time is recorded the moment it is sent. The full admins and the staff with the
--     Behavior module get an in-app notice, a phone alert and an e-mail at once.
--   * Parents are NOT told yet (President 2026-12-06, later the same day): the Principal or an
--     admin (Behavior "edit") checks the report, can change the behavior, the words, the time and
--     "What the school did", and presses Send to parents. Only then do the parents get the
--     in-app notice, phone alert and e-mail, and only then can they see it in Progress → Behavior.
--   * Bad words, hitting and scaring are counted per child per school year; the policy's step
--     for that count (Pre-K/KG table or Grade 1 and up) is worked out and shown to the
--     teacher, the parents and the office. "Something else" is not counted.
--   * Edit and delete are for admins and staff with Behavior "edit", before and after sending.
--     An edit after sending changes what the parents see but sends no new alert. Delete hides the
--     report from everyone (kept in the table with who and when) and renumbers the later ones.
-- All writes go through the functions below; the table has no insert/update/delete policy.
-- No audit trigger: the Activity Log report can be granted to staff and would show the text.
-- Dev: email_now() sends nothing there (email_mode = off); phone alerts work as everywhere.
-- Run in dev AND prod. Re-runnable.
-- ================================================================

create table if not exists public.behavior_reports (
  id             bigserial primary key,
  student_id     uuid not null references public.students (id) on delete cascade,
  kind           text not null check (kind in ('bad_words', 'hitting', 'scaring', 'other')),
  details        text not null check (btrim(details) <> ''),
  occurred_at    timestamptz not null default now(),
  school_year_id int references public.school_years (id),
  grade_name     text,                    -- the child's grade when it happened (picks the policy table)
  nth            int,                     -- 1st, 2nd, ... of this kind this school year (counted kinds only)
  policy_step    text,                    -- what the policy says for that count
  school_action  text,                    -- what the school did (office); parents see it
  reported_by    uuid default auth.uid() references public.profiles (id) on delete set null,
  reporter_name  text,
  notified_at    timestamptz,             -- when the Principal and office were alerted (= when it was sent)
  parents_told   int not null default 0,
  staff_told     int not null default 0,
  approved_at    timestamptz,             -- when it was checked and sent to the parents (null = waiting)
  approved_by    uuid references public.profiles (id) on delete set null,
  approver_name  text,
  deleted_at     timestamptz,
  deleted_by     uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  updated_by     uuid references public.profiles (id) on delete set null
);
-- dev ran the first version (parents told at once): add the review columns and count those as sent
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public'
                   and table_name = 'behavior_reports' and column_name = 'approved_at') then
    alter table public.behavior_reports
      add column approved_at timestamptz,
      add column approved_by uuid references public.profiles (id) on delete set null,
      add column approver_name text;
    update public.behavior_reports set approved_at = coalesce(notified_at, created_at), approver_name = 'sent at once (first version)';
  end if;
end $$;

create index if not exists behavior_reports_student on public.behavior_reports (student_id, kind, school_year_id);
create index if not exists behavior_reports_when on public.behavior_reports (occurred_at desc);

drop trigger if exists behavior_reports_touch on public.behavior_reports;
create trigger behavior_reports_touch before update on public.behavior_reports
  for each row execute function public.trg_touch_updated_at();

-- read: office (Behavior module) and admins see all; parents their own children's once sent to them
-- (not deleted); a teacher the reports they made. No write policies: the functions below do all writing.
alter table public.behavior_reports enable row level security;
drop policy if exists behavior_select on public.behavior_reports;
create policy behavior_select on public.behavior_reports for select using (
  public.can_view('behavior')
  or (deleted_at is null and approved_at is not null and public.is_my_child(student_id))
  or (deleted_at is null and reported_by = auth.uid())
);
revoke all on public.behavior_reports from anon;
grant select on public.behavior_reports to authenticated;
grant all on public.behavior_reports to service_role;
grant usage, select on sequence public.behavior_reports_id_seq to service_role;

-- ---------- helpers ----------
create or replace function public.behavior_kind_label(p_kind text)
returns text language sql immutable as $$
  select case p_kind when 'bad_words' then 'Bad words' when 'hitting' then 'Hitting'
                     when 'scaring' then 'Scaring others with words' else 'Something else' end
$$;

create or replace function public.behavior_ordinal(n int)
returns text language sql immutable as $$
  select n || case when n % 100 between 11 and 13 then 'th'
                   when n % 10 = 1 then 'st' when n % 10 = 2 then 'nd' when n % 10 = 3 then 'rd' else 'th' end
$$;

-- The policy's step (Teacher Guide, 2026-12-05). Pre-K and KG use the younger table.
create or replace function public.behavior_step(p_kind text, p_nth int, p_grade text)
returns text language plpgsql immutable as $$
declare young boolean := coalesce(p_grade, '') ~* '^\s*(pre|kg|k\s*$|kinder)';
begin
  if p_nth is null or p_kind not in ('bad_words', 'hitting', 'scaring') then return null; end if;
  if p_kind = 'bad_words' then
    if p_nth <= 2 then return 'A time-out with the Principal or Admin, and a note to the parent the same day.'; end if;
    if p_nth <= 6 then return 'The parent is called and the child is sent home.'; end if;
    return case when young then 'Suspended for 1 school day.' else 'Suspended for up to 3 school days.' end;
  elsif p_kind = 'hitting' then
    if p_nth <= 3 then return 'The parent is called right away and the child is sent home.'; end if;
    if p_nth <= 6 then return 'The parent is called right away; the child is sent home that day and suspended for 1 more school day.'; end if;
    return case when young then 'Sent home that day, suspended for 1 more school day, and a meeting with the parents about the child''s place.'
                else 'The parent is called right away and the child is suspended for up to 3 school days.' end;
  else  -- scaring others with words
    if young then
      if p_nth <= 2 then return 'A warning and a time-out.'; end if;
      if p_nth <= 4 then return 'The parent is called and the child is sent home.'; end if;
      return 'Suspended for 1 school day.';
    end if;
    if p_nth <= 2 then return 'The parent is called right away and the child is sent home.'; end if;
    return 'Suspended for up to 3 school days.';
  end if;
end; $$;

-- Recount one child's reports of one kind in one school year (after a new report, an edit or a delete).
create or replace function public.behavior_renumber(p_student uuid, p_kind text, p_year int)
returns void language sql security definer set search_path = public as $$
  update public.behavior_reports r
     set nth = x.n, policy_step = public.behavior_step(r.kind, x.n, r.grade_name)
    from (select id, row_number() over (order by occurred_at, id)::int as n
            from public.behavior_reports
           where student_id = p_student and kind = p_kind and school_year_id is not distinct from p_year
             and deleted_at is null) x
   where r.id = x.id and r.kind <> 'other' and (r.nth is distinct from x.n or r.policy_step is distinct from public.behavior_step(r.kind, x.n, r.grade_name));
$$;
revoke execute on function public.behavior_renumber(uuid, text, int) from public, anon, authenticated;

-- who is signed in, as a name for the report ("Sister ...", the teacher's name, or the profile name)
create or replace function public.behavior_me()
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select coalesce(nullif(btrim(t.first_name || ' ' || t.last_name), ''), p.full_name)
                     from public.profiles p left join public.teachers t on t.user_id = p.id
                    where p.id = auth.uid() limit 1), 'Staff')
$$;
revoke execute on function public.behavior_me() from public, anon, authenticated;

-- ---------- record (teacher app, office, admins): the Principal and office are told, parents are not yet ----------
create or replace function public.behavior_report(p_student uuid, p_kind text, p_details text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  e record; who text; rid bigint; r record; lbl text; s_title text; s_msg text;
  x record; nid bigint; n_staff int := 0; n_linked int;
begin
  if p_kind is null or p_kind not in ('bad_words', 'hitting', 'scaring', 'other') then
    raise exception 'Choose what happened.';
  end if;
  if coalesce(btrim(p_details), '') = '' then raise exception 'Write a few words about what happened.'; end if;
  select en.id, en.school_year_id, en.grade_name, s.first_name, s.last_name into e
    from public.enrollments en
    join public.students s on s.id = en.student_id
    join public.school_years y on y.id = en.school_year_id and y.is_current
   where en.student_id = p_student and en.status = 'active'
   order by en.enrollment_date desc limit 1;
  if e.id is null then raise exception 'This child is not enrolled this school year.'; end if;
  if not (public.can_edit('behavior') or public.teaches_enrollment(e.id)) then
    raise exception 'Only the child''s teacher, the office or an admin can report behavior.';
  end if;
  who := public.behavior_me();

  insert into public.behavior_reports (student_id, kind, details, school_year_id, grade_name, reporter_name)
  values (p_student, p_kind, left(btrim(p_details), 2000), e.school_year_id, e.grade_name, who)
  returning id into rid;
  if p_kind <> 'other' then perform public.behavior_renumber(p_student, p_kind, e.school_year_id); end if;
  select * into r from public.behavior_reports where id = rid;
  lbl := public.behavior_kind_label(p_kind);
  select count(*)::int into n_linked from public.parent_students ps
    join public.profiles p on p.id = ps.parent_id and not coalesce(p.suspended, false)
   where ps.student_id = p_student;

  -- full admins + staff with the Behavior module (not the person reporting): in-app + phone + e-mail
  s_title := '⚑ To check: ' || e.first_name || ' ' || e.last_name || ' (' || coalesce(e.grade_name, '?') || ') — '
          || lower(lbl) || coalesce(', ' || public.behavior_ordinal(r.nth), '');
  s_msg := 'Reported by ' || who || ' at ' || to_char(r.occurred_at at time zone 'America/Los_Angeles', 'FMHH12:MI AM')
        || ': "' || left(btrim(p_details), 300) || '"'
        || coalesce(chr(10) || 'The policy says: ' || r.policy_step, '')
        || chr(10) || 'The parents have not been told yet. Open it, check the words, then press Send to parents.';
  for x in select p.id, p.email, p.full_name from public.profiles p
            where not coalesce(p.suspended, false) and p.id is distinct from auth.uid()
              and (p.role = 'admin'
                   or (p.role = 'staff' and exists (select 1 from public.staff_permissions sp
                                                     where sp.user_id = p.id and sp.module = 'behavior'))) loop
    insert into public.notifications (recipient_id, title, message, priority, link_path, emailed, admin_only)
    values (x.id, left(s_title, 200), left(s_msg, 500), 'action', '/admin/behavior?id=' || rid, false, true)
    returning id into nid;
    if public.email_now(x.email, x.full_name, s_title, s_msg || chr(10) || chr(10) || 'Open it in the portal: Students & Classes → Behavior.') then
      update public.notifications set emailed = true where id = nid;
    end if;
    n_staff := n_staff + 1;
  end loop;

  update public.behavior_reports set notified_at = now(), staff_told = n_staff where id = rid;
  return jsonb_build_object('id', rid, 'kind', p_kind, 'nth', r.nth, 'policy_step', r.policy_step,
                            'first_name', e.first_name, 'occurred_at', r.occurred_at,
                            'parents_linked', n_linked, 'staff_told', n_staff);
end; $$;
revoke execute on function public.behavior_report(uuid, text, text) from public, anon;
grant execute on function public.behavior_report(uuid, text, text) to authenticated;

-- ---------- tell the parents: in-app + phone alert (push trigger) + e-mail now (daily job retries) ----------
-- Built from the report as it stands after the check, so the parents read the checked words.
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
  p_short := lbl || coalesce(', ' || public.behavior_ordinal(r.nth) || ' time this school year', '') || '. See Progress → Behavior.';
  p_mail := 'The school recorded a behavior notice for ' || fname || ' on ' || whenx || ': ' || lower(lbl) || '.' || chr(10) || chr(10)
         || '"' || r.details || '"' || chr(10) || chr(10)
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

-- ---------- office: change (behavior, words, time, what the school did), send to parents, delete ----------
drop function if exists public.behavior_update(bigint, text, text, text);
create or replace function public.behavior_update(p_id bigint, p_kind text, p_details text, p_action text, p_when timestamptz default null)
returns void language plpgsql security definer set search_path = public as $$
declare o record;
begin
  if not public.can_edit('behavior') then raise exception 'Only the Principal, an admin or the office can change a report.'; end if;
  select * into o from public.behavior_reports where id = p_id and deleted_at is null;
  if o.id is null then raise exception 'Report not found.'; end if;
  if p_kind is not null and p_kind not in ('bad_words', 'hitting', 'scaring', 'other') then raise exception 'Unknown behavior.'; end if;
  if p_details is not null and btrim(p_details) = '' then raise exception 'The report needs a few words.'; end if;
  if p_when is not null and p_when > now() + interval '5 minutes' then raise exception 'The time cannot be in the future.'; end if;
  update public.behavior_reports
     set kind = coalesce(p_kind, kind),
         details = coalesce(left(btrim(p_details), 2000), details),
         occurred_at = coalesce(p_when, occurred_at),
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

-- the Principal's / an admin's check: save any changes, then tell the parents (once)
create or replace function public.behavior_approve(p_id bigint, p_kind text, p_details text, p_action text, p_when timestamptz default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o record; n int;
begin
  if not public.can_edit('behavior') then raise exception 'Only the Principal, an admin or the office can send a report to the parents.'; end if;
  select * into o from public.behavior_reports where id = p_id and deleted_at is null for update;
  if o.id is null then raise exception 'Report not found.'; end if;
  if o.approved_at is not null then raise exception 'This report was already sent to the parents.'; end if;
  perform public.behavior_update(p_id, p_kind, p_details, p_action, p_when);
  n := public.behavior_tell_parents(p_id);
  return jsonb_build_object('parents_told', n);
end; $$;
revoke execute on function public.behavior_approve(bigint, text, text, text, timestamptz) from public, anon;
grant execute on function public.behavior_approve(bigint, text, text, text, timestamptz) to authenticated;

create or replace function public.behavior_delete(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare o record;
begin
  if not public.can_edit('behavior') then raise exception 'Only the Principal, an admin or the office can delete a report.'; end if;
  update public.behavior_reports set deleted_at = now(), deleted_by = auth.uid(), updated_by = auth.uid()
   where id = p_id and deleted_at is null returning * into o;
  if o.id is null then raise exception 'Report not found.'; end if;
  perform public.behavior_renumber(o.student_id, o.kind, o.school_year_id);
  update public.notifications set is_read = true where link_path = '/admin/behavior?id=' || p_id and not is_read;
end; $$;
revoke execute on function public.behavior_delete(bigint) from public, anon;
grant execute on function public.behavior_delete(bigint) to authenticated;

-- ---------- office list: names, grade, waiting or sent, and whether the parents have opened it ----------
-- (security definer so a staff login with Behavior but not Students still sees the child's name)
drop function if exists public.behavior_list();
create or replace function public.behavior_list()
returns table (id bigint, student_id uuid, first_name text, last_name text, grade_name text, kind text, details text,
               occurred_at timestamptz, nth int, policy_step text, school_action text, reporter_name text,
               parents_linked int, parents_told int, parents_read int, staff_told int,
               approved_at timestamptz, approver_name text, created_at timestamptz, updated_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, r.student_id, s.first_name, s.last_name, r.grade_name, r.kind, r.details, r.occurred_at, r.nth,
         r.policy_step, r.school_action, r.reporter_name,
         (select count(*)::int from public.parent_students ps
            join public.profiles p on p.id = ps.parent_id and not coalesce(p.suspended, false)
           where ps.student_id = r.student_id),
         r.parents_told,
         (select count(*)::int from public.notifications n
           where n.link_path = '/parent/progress?b=' || r.id and n.is_read),
         r.staff_told, r.approved_at, r.approver_name, r.created_at, r.updated_at
    from public.behavior_reports r join public.students s on s.id = r.student_id
   where public.can_view('behavior') and r.deleted_at is null
   order by r.occurred_at desc, r.id desc
$$;
revoke execute on function public.behavior_list() from public, anon;
grant execute on function public.behavior_list() to authenticated;

-- children the office can report on (current school year, active), for Admin → Behavior → Report
create or replace function public.behavior_children()
returns table (student_id uuid, first_name text, last_name text, grade_name text, photo text)
language sql stable security definer set search_path = public as $$
  select s.id, s.first_name, s.last_name, en.grade_name, s.profile_photo_url
    from public.enrollments en
    join public.students s on s.id = en.student_id and not s.archived
    join public.school_years y on y.id = en.school_year_id and y.is_current
   where en.status = 'active' and public.can_edit('behavior')
   order by s.first_name, s.last_name
$$;
revoke execute on function public.behavior_children() from public, anon;
grant execute on function public.behavior_children() to authenticated;

-- ---------- admin links → module (staff alert copies and menu badges) ----------
create or replace function public.module_for_admin_link(p text)
returns text language sql immutable as $$
  select case
    when p is null or p not like '/admin/%' then null
    when p like '/admin/teacher-requests%' then 'teacher_requests'
    when p like '/admin/reports/attendance%' then 'report_attendance'
    when p like '/admin/reports/fees%'     then 'report_fees'
    when p like '/admin/reports/activity%' then 'report_activity'
    when p like '/admin/redcomet%'         then 'redcomet'
    when p like '/admin/admissions%'       then 'admissions'
    when p like '/admin/volunteers%'       then 'volunteers'
    when p like '/admin/behavior%'         then 'behavior'
    when p like '/admin/students%' or p like '/admin/attendance%' then 'students'
    when p like '/admin/parents%' or p like '/admin/parent-activity%' then 'parents'
    when p like '/admin/meetings%'         then 'meetings'
    when p like '/admin/teachers%'         then 'teachers'
    when p like '/admin/fees%'             then 'fees'
    when p like '/admin/updates%' or p like '/admin/assignments%' then 'academics'
    when p like '/admin/calendar%'         then 'calendar'
    when p like '/admin/announcements%'    then 'announcements'
    when p like '/admin/social%'           then 'social'
    when p like '/admin/feedback%'         then 'feedback'
    when p like '/admin/tasks%'            then 'tasks'
    when p like '/admin/settings%'         then 'settings'
    else null end
$$;

-- check
select 'table' as item, count(*)::text as value from information_schema.tables
 where table_schema = 'public' and table_name = 'behavior_reports'
union all select 'functions', count(*)::text from pg_proc
 where pronamespace = 'public'::regnamespace
   and proname in ('behavior_report', 'behavior_update', 'behavior_approve', 'behavior_tell_parents', 'behavior_me', 'behavior_delete', 'behavior_list', 'behavior_children', 'behavior_step', 'behavior_renumber', 'behavior_kind_label', 'behavior_ordinal')
union all select 'waiting for a check', count(*)::text from public.behavior_reports where approved_at is null and deleted_at is null
union all select 'step check (KG, bad words, 3rd)', public.behavior_step('bad_words', 3, 'KG')
union all select 'step check (Grade 1, scaring, 1st)', public.behavior_step('scaring', 1, 'Grade 1');
