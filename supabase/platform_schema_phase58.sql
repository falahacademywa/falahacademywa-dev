-- ================================================================
-- FALAH ACADEMY PLATFORM — Phase 58 (President 2026-12-12): alerts, announcements on top, checklists
--
--   1. "When a wrong photo is uploaded, only that teacher, admin and me should be seeing the alert..
--      not every teacher": record_photo_check() alerts the teacher who uploaded the photo, the full
--      admins and staff with edit on Red Comet. Other teachers of the grade no longer get it.
--   2. "Wednesday Reminder should go to every teacher for grade KG and above... also admin and me":
--      run_teacher_reminders() reminds only teachers who teach KG or a higher grade this school year;
--      the full admins (and, by the usual copy, staff with Red Comet) get one note that the teachers
--      were reminded. Their note is not e-mailed (bell and phone only).
--   3. "If a student is absent for 3 days or more... admin & me should get notification": the
--      attendance trigger that already alerts the parents after 3 school days absent in a row now
--      also alerts the full admins and staff with Students, every further absent day included.
--   4. Announcements stay on top of the parent Feed until the parent acknowledges them or until
--      announcements.top_until passes (empty = 7 days after publishing; the portal applies it).
--   5. Checklists (new module 'checklists'): named lists of students and/or teachers with a tick per
--      name. A staff login sees and changes only its own (and, if shared, ticks the President's
--      shared ones); it can archive and restore but never delete. Full admins see, change, archive
--      and delete every checklist.
--   6. Formatted text in class updates and behavior reports: plain_text() keeps alerts and e-mails
--      plain; the phase 22 class-update alert and the phase 54 behavior functions use it.
--   7. Pictures pasted into a class update's text: the class-updates read policy also looks in the
--      text (STORAGE POLICY CHANGE; needs the President's yes before prod).
-- $0. Run in dev AND prod, after phases 54-57. Re-runnable.
-- ================================================================

-- ---------- 1. wrong-photo alert: the uploader, full admins, staff with Red Comet edit ----------
-- Same as phase 37 except the recipients: no more "every teacher of the student's grade".
create or replace function public.record_photo_check(p_id bigint, p_ok boolean, p_label text, p_score numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare w record; who uuid; notes jsonb := '[]'::jsonb; nid bigint; em text; nm text;
        sname text; gname text; cnt int; subj text; msg text;
begin
  select wu.*, s.first_name, g.name as grade_name into w
    from public.work_uploads wu
    join public.enrollments e on e.id = wu.enrollment_id
    join public.students s on s.id = e.student_id
    join public.grades g on g.id = e.grade_id
   where wu.id = p_id;
  if w is null then return jsonb_build_object('found', false); end if;
  if w.check_status <> 'pending' then return jsonb_build_object('found', true, 'skipped', w.check_status); end if;
  update public.work_uploads
     set check_status = case when p_ok then 'ok' else 'flagged' end,
         check_label = p_label, check_score = p_score, checked_at = now()
   where id = p_id;
  if p_ok then return jsonb_build_object('found', true, 'flagged', false); end if;

  sname := btrim(w.first_name); gname := w.grade_name; subj := coalesce(w.subject, 'workbook');
  select count(*) into cnt from public.work_uploads
   where enrollment_id = w.enrollment_id and subject is not distinct from w.subject and check_status = 'flagged';
  msg := case when cnt <= 1 then
      'A ' || subj || ' photo for ' || sname || ' (' || gname || ', ' || to_char(w.taken_at, 'Mon DD') ||
      ') does not look like a workbook page (' || coalesce(p_label, 'unclear') || '). Open it and delete it, or mark it as school work. It will not go to the office until then.'
    else
      cnt || ' ' || subj || ' photos for ' || sname || ' (' || gname || ', latest ' || to_char(w.taken_at, 'Mon DD') ||
      ') do not look like workbook pages (latest: ' || coalesce(p_label, 'unclear') || '). Open them and delete them, or mark them as school work. They will not go to the office until then.'
    end;
  for who in
    select distinct x.uid from (
      select w.uploaded_by as uid                                                   -- the teacher who uploaded it
      union select p.id from public.profiles p where p.role = 'admin' and not coalesce(p.suspended, false)
      union select sp.user_id from public.staff_permissions sp
              join public.profiles p on p.id = sp.user_id and p.role = 'staff' and not coalesce(p.suspended, false)
             where sp.module = 'redcomet' and sp.level = 'edit'
    ) x where x.uid is not null
  loop
    insert into public.notifications (recipient_id, title, message, priority, link_path)
    values (who, 'Red Comet photo needs a look', msg, 'action',
            case when exists (select 1 from public.profiles where id = who and role in ('admin', 'staff'))
                 then '/admin/redcomet?check=flagged&student=' || w.enrollment_id || '&subject=' || subj
                 else '/teacher/progress?student=' || w.enrollment_id || '&subject=' || subj end)
    returning id into nid;
    select email, full_name into em, nm from public.profiles where id = who;
    notes := notes || jsonb_build_object('id', nid, 'email', em, 'name', nm);
  end loop;
  return jsonb_build_object('found', true, 'flagged', true, 'student', sname, 'grade', gname,
                            'subject', w.subject, 'taken_at', w.taken_at, 'path', w.path, 'notifications', notes);
end; $$;
revoke all on function public.record_photo_check(bigint, boolean, text, numeric) from public, anon, authenticated;
grant execute on function public.record_photo_check(bigint, boolean, text, numeric) to service_role;

-- ---------- 2. Wednesday reminder: teachers of KG and above, plus a note to the office ----------
create or replace function public.run_teacher_reminders()
returns int language plpgsql security definer set search_path = public as $$
declare n int := 0; today_local date; t record; kg int;
begin
  today_local := (now() at time zone 'America/Los_Angeles')::date;
  if extract(isodow from today_local) <> 3 then return 0; end if;      -- Wednesday only
  select min(level_order) into kg from public.grades where name in ('KG', 'Kindergarten');
  for t in
    select distinct tc.user_id, tc.first_name
      from public.teachers tc
      join public.teacher_grades tg on tg.teacher_id = tc.id
      join public.school_years y on y.id = tg.school_year_id and y.is_current
      join public.grades g on g.id = tg.grade_id
     where tc.app_access and tc.active and tc.user_id is not null
       and g.level_order >= coalesce(kg, 2)                              -- KG and above (not Pre-K only)
       and not exists (select 1 from public.notifications x
                        where x.recipient_id = tc.user_id and x.title = 'Red Comet photos this week'
                          and x.created_at > now() - interval '6 days')
  loop
    insert into public.notifications (recipient_id, title, message, priority, link_path)
    values (t.user_id, 'Red Comet photos this week',
            'Assalamu Alaikum ' || t.first_name || ', it is Wednesday — please upload this week''s Red Comet workbook pages for your students '
            || 'on the Red Comet tab (English, Maths, Science), and post the weekly class update for parents. '
            || 'JazakAllah khair. — Muneeb Abbasi, Principal, Falah Academy',
            'important', '/teacher/progress');
    n := n + 1;
  end loop;
  -- the President (and staff with Red Comet, by the usual copy): one note a week, no e-mail
  if n > 0 and not exists (select 1 from public.notifications x join public.profiles p on p.id = x.recipient_id and p.role = 'admin'
                            where x.title = 'Red Comet photos this week' and x.created_at > now() - interval '6 days') then
    perform public.alert_admins('Red Comet photos this week',
      'Wednesday reminder sent to ' || n || ' teacher' || case when n = 1 then '' else 's' end ||
      ' of KG and above: upload this week''s Red Comet workbook pages and post the weekly class update.',
      '/admin/redcomet', 'info', false);
  end if;
  return n;
end; $$;
revoke all on function public.run_teacher_reminders() from public, anon, authenticated;   -- service role (the Action) only
grant execute on function public.run_teacher_reminders() to service_role;

-- ---------- 3. absent 3 school days in a row: the office hears too ----------
-- Same as phase 3 for the parents; adds one alert per absent day (day 3 onward) to the full admins,
-- copied to staff with Students. Only for recent days, so a back-filled old register stays quiet.
create or replace function public.trg_attendance_alert()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  sid uuid; sname text; fullname text; gname text;
  consec int; lates int; streak int; ttl text; msg text;
begin
  select e.student_id, s.first_name, trim(s.first_name || ' ' || coalesce(s.last_name, '')), g.name
    into sid, sname, fullname, gname
  from public.enrollments e join public.students s on s.id = e.student_id
  left join public.grades g on g.id = e.grade_id
  where e.id = new.enrollment_id;

  if new.status = 'absent' then
    select count(*) into consec from (
      select status from public.attendance
      where enrollment_id = new.enrollment_id and date <= new.date
      order by date desc limit 3
    ) last3 where status = 'absent';
    if consec = 3 then
      perform public.notify_parents_of_student(
        sid, 'Attendance alert: ' || sname,
        sname || ' has been marked absent 3 school days in a row. Please contact the school office.',
        'action', '/parent');
      if new.date >= public.school_today() - 7 then
        select count(*) into streak from public.attendance a
         where a.enrollment_id = new.enrollment_id and a.date <= new.date
           and a.date > coalesce((select max(b.date) from public.attendance b
                                   where b.enrollment_id = new.enrollment_id and b.date <= new.date
                                     and b.status <> 'absent'), '-infinity'::date);
        ttl := 'Absent ' || streak || ' days in a row: ' || fullname;
        msg := coalesce(gname || ' · ', '') || fullname || ' has been marked absent ' || streak ||
               ' school days in a row (latest ' || to_char(new.date, 'Dy Mon DD') || '). The parents were alerted too.';
        if not exists (select 1 from public.notifications x where x.title = ttl and x.message = msg
                        and x.created_at > now() - interval '1 day') then
          perform public.alert_admins(ttl, msg, '/admin/students/' || sid, 'action', false);
        end if;
      end if;
    end if;
  end if;

  if new.status = 'late' then
    select count(*) into lates from public.attendance
    where enrollment_id = new.enrollment_id and status = 'late'
      and date >= new.date - interval '14 days' and date <= new.date;
    if lates = 3 then
      perform public.notify_parents_of_student(
        sid, 'Late arrivals: ' || sname,
        sname || ' has been marked late 3 times in the last two weeks.',
        'important', '/parent');
    end if;
  end if;
  return new;
end; $$;
drop trigger if exists attendance_alert on public.attendance;
create trigger attendance_alert after insert or update of status on public.attendance
  for each row execute function public.trg_attendance_alert();

-- ---------- 4. announcements: keep on top of the parent Feed until ----------
alter table public.announcements add column if not exists top_until date;
comment on column public.announcements.top_until is
  'Parent Feed: on top until this day (Pacific) unless the parent acknowledged it; null = 7 days after publish_date (phase 58)';

-- ---------- 5. checklists ----------
create table if not exists public.checklists (
  id          bigserial primary key,
  name        text not null check (length(btrim(name)) between 1 and 200),
  owner_id    uuid not null default auth.uid() references public.profiles on delete cascade,
  shared      boolean not null default false,          -- a full admin's list the office may see and tick
  sort_by     text not null default 'name' check (sort_by in ('name', 'grade', 'added')),
  archived_at timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create table if not exists public.checklist_items (
  id              bigserial primary key,
  checklist_id    bigint not null references public.checklists on delete cascade,
  student_id      uuid references public.students on delete cascade,
  teacher_id      uuid references public.teachers on delete cascade,
  added_at        timestamptz not null default now(),
  checked_at      timestamptz,
  checked_by      uuid references public.profiles on delete set null,
  checked_by_name text,
  constraint checklist_items_one check (num_nonnulls(student_id, teacher_id) = 1)
);
create unique index if not exists checklist_items_student on public.checklist_items (checklist_id, student_id) where student_id is not null;
create unique index if not exists checklist_items_teacher on public.checklist_items (checklist_id, teacher_id) where teacher_id is not null;
create index if not exists checklists_owner on public.checklists (owner_id);

alter table public.checklists enable row level security;
alter table public.checklist_items enable row level security;
grant select, insert, update, delete on public.checklists, public.checklist_items to authenticated;
grant all on public.checklists, public.checklist_items to service_role;
grant usage, select on sequence public.checklists_id_seq, public.checklist_items_id_seq to authenticated, service_role;

-- who may see / change / tick a checklist (always true or false, never null)
create or replace function public.checklist_can(p_id bigint, p_what text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.is_admin(), false) or coalesce((
    select case p_what
             when 'see'  then public.can_view('checklists') and (c.owner_id = auth.uid() or c.shared)
             when 'tick' then public.can_edit('checklists') and (c.owner_id = auth.uid() or c.shared)
             when 'edit' then public.can_edit('checklists') and c.owner_id = auth.uid()
             else false end
      from public.checklists c where c.id = p_id), false)
$$;
revoke execute on function public.checklist_can(bigint, text) from public, anon;
grant execute on function public.checklist_can(bigint, text) to authenticated;

drop policy if exists checklists_read on public.checklists;
create policy checklists_read on public.checklists for select
  using (public.is_admin() or (public.can_view('checklists') and (owner_id = auth.uid() or shared)));
drop policy if exists checklists_insert on public.checklists;
create policy checklists_insert on public.checklists for insert
  with check (public.can_edit('checklists') and owner_id = auth.uid());
drop policy if exists checklists_update on public.checklists;
create policy checklists_update on public.checklists for update
  using (public.is_admin() or (public.can_edit('checklists') and owner_id = auth.uid()))
  with check (public.is_admin() or (public.can_edit('checklists') and owner_id = auth.uid()));
drop policy if exists checklists_delete on public.checklists;          -- delete: full admins only
create policy checklists_delete on public.checklists for delete using (public.is_admin());

drop policy if exists checklist_items_read on public.checklist_items;
create policy checklist_items_read on public.checklist_items for select using (public.checklist_can(checklist_id, 'see'));
drop policy if exists checklist_items_insert on public.checklist_items;
create policy checklist_items_insert on public.checklist_items for insert with check (public.checklist_can(checklist_id, 'edit'));
drop policy if exists checklist_items_delete on public.checklist_items;
create policy checklist_items_delete on public.checklist_items for delete using (public.checklist_can(checklist_id, 'edit'));
-- no update policy on items: ticking goes through checklist_tick(), which records who and when

-- a staff login keeps its own lists: it cannot hand one to someone else or share it
create or replace function public.trg_checklist_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(public.is_admin(), false) then
    new.owner_id := old.owner_id;
    new.shared := old.shared;
  end if;
  new.updated_at := now();
  return new;
end; $$;
drop trigger if exists checklist_guard on public.checklists;
create trigger checklist_guard before update on public.checklists
  for each row execute function public.trg_checklist_guard();

create or replace function public.checklist_tick(p_item bigint, p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
declare c public.checklists;
begin
  select cl.* into c from public.checklists cl join public.checklist_items i on i.checklist_id = cl.id where i.id = p_item;
  if not found or not public.checklist_can(c.id, 'tick') then raise exception 'Checklist not found'; end if;
  if c.archived_at is not null then raise exception 'This checklist is archived. Restore it first.'; end if;
  update public.checklist_items
     set checked_at = case when p_on then now() end,
         checked_by = case when p_on then auth.uid() end,
         checked_by_name = case when p_on then public.my_name() end
   where id = p_item and (checked_at is null) = p_on;
  update public.checklists set updated_at = now() where id = c.id;
end; $$;
revoke execute on function public.checklist_tick(bigint, boolean) from public, anon;
grant execute on function public.checklist_tick(bigint, boolean) to authenticated;

-- ---------- 6. formatted text (class updates, behavior reports) ----------
-- "Can we make teacher's feedback textbox as format enabled... bold, italic, increase font size...
-- retain the format of copy paste... paste image" (President 2026-12-12; class updates and behavior
-- "for now"). The portal now stores these two texts as a small, cleaned set of HTML (bold, italic,
-- underline, sizes, lists, and in class updates pictures). Alerts and e-mails stay plain text:
-- plain_text() keeps the words and line breaks and drops the formatting. Old plain posts are unchanged.
create or replace function public.plain_text(t text)
returns text language plpgsql immutable as $$
declare s text := coalesce(t, '');
begin
  if s !~ '<[a-zA-Z/]' then                                   -- already plain (older posts): only drop **bold** stars
    return btrim(replace(s, '**', ''));
  end if;
  s := regexp_replace(s, '<\s*li[^>]*>', E'\n• ', 'gi');
  s := regexp_replace(s, '<\s*img[^>]*>', ' [picture] ', 'gi');
  s := regexp_replace(s, '<\s*(br|/p|/div|/li|/h[1-6]|/ul|/ol)\s*/?\s*>', E'\n', 'gi');
  s := regexp_replace(s, '<[^>]*>', '', 'g');
  s := replace(replace(replace(replace(replace(s, '&nbsp;', ' '), '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&#39;', '''');
  s := replace(s, '&amp;', '&');
  s := regexp_replace(s, E'[ \t]+', ' ', 'g');
  s := regexp_replace(s, E' *\n *', E'\n', 'g');
  s := regexp_replace(s, E'\n{3,}', E'\n\n', 'g');
  return btrim(s, E' \n');
end; $$;
grant execute on function public.plain_text(text) to authenticated, service_role;

-- the bell alert for a new class update (phase 22): the words only
create or replace function public.trg_class_update_admin_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare who text; target text; sname text;
begin
  if new.teacher_email is not null then
    select first_name || ' ' || last_name into who from public.teachers where lower(email) = lower(new.teacher_email) limit 1;
  end if;
  who := coalesce(who, new.teacher_email, 'A teacher');
  if new.enrollment_id is not null then
    select s.first_name || ' ' || s.last_name into sname
    from public.enrollments e join public.students s on s.id = e.student_id where e.id = new.enrollment_id;
    target := coalesce(sname, 'one student');
  else
    select name into target from public.grades where id = new.grade_id;
    target := coalesce(target, 'a class');
  end if;
  perform public.notify_admins(
    'Class update: ' || coalesce(new.subject, 'General') || ' · ' || target,
    who || ' posted a ' || coalesce(new.subject, 'General') || ' update for ' || target ||
      case when new.homework_due is not null then ' (homework due ' || to_char(new.homework_due, 'Mon DD') || ')' else '' end ||
      ': ' || left(regexp_replace(public.plain_text(new.note), '\s+', ' ', 'g'), 140) ||
      case when length(public.plain_text(new.note)) > 140 then '…' else '' end,
    'info', '/admin/updates', false);
  return new;
end; $$;
drop trigger if exists class_updates_admin_notify on public.class_updates;
create trigger class_updates_admin_notify after insert on public.class_updates
  for each row execute function public.trg_class_update_admin_notify();

-- behavior reports (phase 54): stored formatted (up to 8000 characters with the formatting); "empty"
-- means no words; the office alert and the parents' e-mail use the words only
create or replace function public.behavior_report(p_student uuid, p_kind text, p_details text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  e record; who text; rid bigint; r record; lbl text; s_title text; s_msg text;
  x record; nid bigint; n_staff int := 0; n_linked int;
begin
  if p_kind is null or p_kind not in ('bad_words', 'hitting', 'scaring', 'other') then
    raise exception 'Choose what happened.';
  end if;
  if public.plain_text(p_details) = '' then raise exception 'Write a few words about what happened.'; end if;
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
  values (p_student, p_kind, left(btrim(p_details), 8000), e.school_year_id, e.grade_name, who)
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
        || ': "' || left(public.plain_text(p_details), 300) || '"'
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

create or replace function public.behavior_update(p_id bigint, p_kind text, p_details text, p_action text, p_when timestamptz default null)
returns void language plpgsql security definer set search_path = public as $$
declare o record;
begin
  if not public.can_edit('behavior') then raise exception 'Only the Principal, an admin or the office can change a report.'; end if;
  select * into o from public.behavior_reports where id = p_id and deleted_at is null;
  if o.id is null then raise exception 'Report not found.'; end if;
  if p_kind is not null and p_kind not in ('bad_words', 'hitting', 'scaring', 'other') then raise exception 'Unknown behavior.'; end if;
  if p_details is not null and public.plain_text(p_details) = '' then raise exception 'The report needs a few words.'; end if;
  if p_when is not null and p_when > now() + interval '5 minutes' then raise exception 'The time cannot be in the future.'; end if;
  update public.behavior_reports
     set kind = coalesce(p_kind, kind),
         details = coalesce(left(btrim(p_details), 8000), details),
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

-- ---------- 7. pictures inside a class update's text ----------
-- A picture pasted into the text lives in the class-updates bucket like the attached photos. Who may
-- open it: the same rule as phase 39 (whoever can read a class update that names the file), now also
-- looking in the text itself. STORAGE POLICY CHANGE: confirm with the President before running in prod.
drop policy if exists class_updates_photo_read on storage.objects;
create policy class_updates_photo_read on storage.objects for select to authenticated
  using (bucket_id = 'class-updates' and (
    public.is_admin() or owner = auth.uid()
    or exists (select 1 from public.class_updates cu
                where position('/class-updates/' || storage.objects.name in
                               coalesce(cu.attachment_url, '') || ' ' || array_to_string(cu.attachment_urls, ' ')
                               || ' ' || coalesce(cu.note, '')) > 0)));

-- check
select 'top_until column' as item, count(*)::text as value from information_schema.columns
 where table_schema = 'public' and table_name = 'announcements' and column_name = 'top_until'
union all select 'checklist tables', count(*)::text from information_schema.tables
 where table_schema = 'public' and table_name in ('checklists', 'checklist_items')
union all select 'functions', count(*)::text from pg_proc
 where proname in ('record_photo_check', 'run_teacher_reminders', 'trg_attendance_alert', 'checklist_can', 'checklist_tick', 'trg_checklist_guard', 'plain_text')
union all select 'plain_text test', public.plain_text('<p><b>Level 8</b> done</p><ul><li>Madd</li><li>Leen</li></ul>');
