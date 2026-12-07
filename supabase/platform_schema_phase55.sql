-- ================================================================
-- FALAH ACADEMY PLATFORM — Phase 55 (President 2026-12-07): a task can wait on other tasks
--
--   admin_tasks.waits_on    the numbers of the tasks this one cannot go ahead before. Set in the
--                           portal (Edit → Waits on) or, in the office records (TODO.md), with
--                           [waits on: #170] in the task text (the hourly sync carries it both ways).
--   admin_tasks.blocked_by  those of them still open. Kept up to date by the triggers below, so the
--                           task list, the Dashboard tile and the menu count all agree, for every login.
--   While blocked_by is not empty the task shows 🔵 "Waiting for task N" instead of its date colour.
--   When the last task it waits on is closed: a line in its history and an alert (bell + phone, never
--   e-mail) to the full admins and to the staff login it is given to: "Task 91 can go ahead".
--   task_edit() accepts "waits_on": tasks that exist and that the caller can see, not itself, no circles.
-- $0: two columns, functions and triggers in the existing project.
-- Run in dev AND prod. Re-runnable.
-- ================================================================

alter table public.admin_tasks
  add column if not exists waits_on   text[] not null default '{}',
  add column if not exists blocked_by text[] not null default '{}';
create index if not exists admin_tasks_waits_on on public.admin_tasks using gin (waits_on);

-- the tasks in p_waits that are still open, by number
create or replace function public.task_open_of(p_waits text[], p_self text)
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(t.code order by t.task_no, t.code), '{}')
    from public.admin_tasks t
   where t.code = any(coalesce(p_waits, '{}')) and t.code is distinct from p_self and not t.is_done
$$;
revoke execute on function public.task_open_of(text[], text) from public, anon, authenticated;

-- a clean list: "#170" -> "170", no blanks, no duplicates, not the task itself, in number order
create or replace function public.task_codes_clean(p text[], p_self text)
returns text[] language sql immutable as $$
  select coalesce(array_agg(x order by (case when x ~ '^\d+$' then x::int end) nulls last, x), '{}')
    from (select distinct trim(ltrim(trim(v), '#')) as x from unnest(coalesce(p, '{}')) v) s
   where x <> '' and x is distinct from p_self
$$;

-- before a row is saved: tidy the list and work out what still blocks it
create or replace function public.trg_admin_tasks_waits_before()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.waits_on := public.task_codes_clean(new.waits_on, new.code);
  new.blocked_by := case when new.is_done then '{}'::text[] else public.task_open_of(new.waits_on, new.code) end;
  return new;
end; $$;
revoke execute on function public.trg_admin_tasks_waits_before() from public, anon, authenticated;
drop trigger if exists admin_tasks_waits_before on public.admin_tasks;
create trigger admin_tasks_waits_before before insert or update of waits_on, is_done on public.admin_tasks
  for each row execute function public.trg_admin_tasks_waits_before();

-- after a task is closed, reopened, added or deleted: the tasks waiting on it follow
create or replace function public.trg_admin_tasks_waits_after()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  c text; closed boolean := false; reopened boolean := false;
  d public.admin_tasks; nb text[]; ttl text; msg text; lnk text;
begin
  if tg_op = 'UPDATE' then
    if new.is_done is not distinct from old.is_done then return null; end if;
    closed := new.is_done; reopened := not new.is_done;
    c := new.code;
  elsif tg_op = 'INSERT' then
    c := new.code;
  else
    c := old.code;
  end if;
  -- (the note and alert do not depend on blocked_by having changed: when the office sync closes a
  -- task, the row waiting on it may already have been recomputed earlier in the same statement)
  for d in select * from public.admin_tasks t where c = any(t.waits_on) and t.code <> c and not t.is_done loop
    nb := public.task_open_of(d.waits_on, d.code);
    if nb is distinct from d.blocked_by then
      update public.admin_tasks set blocked_by = nb where code = d.code;
    end if;
    if closed then
      if cardinality(nb) = 0 then
        perform public.task_note_add(d.code, 'change', 'Task ' || c || ' is done: nothing left to wait for');
        lnk := '/admin/tasks?task=' || d.code;
        ttl := 'Task ' || d.code || ' can go ahead';
        msg := 'Task ' || c || ' is done (' || left(public.task_snippet(new.task), 80) || '), so this one is free to start: '
               || public.task_snippet(d.task);
        perform public.alert_admins(ttl, msg, lnk, 'info', true);
        if exists (select 1 from public.profiles where id = d.assigned_user and role = 'staff') then
          perform public.alert_user(d.assigned_user, ttl, msg, lnk);
        end if;
      else
        perform public.task_note_add(d.code, 'change', 'Task ' || c || ' is done; still waits on ' || array_to_string(nb, ', '));
      end if;
    elsif reopened then
      perform public.task_note_add(d.code, 'change', 'Task ' || c || ' was reopened: waiting for it again');
    end if;
  end loop;
  return null;
end; $$;
revoke execute on function public.trg_admin_tasks_waits_after() from public, anon, authenticated;
drop trigger if exists admin_tasks_waits_after on public.admin_tasks;
create trigger admin_tasks_waits_after after insert or delete or update of is_done on public.admin_tasks
  for each row execute function public.trg_admin_tasks_waits_after();

-- ---------- task_edit (phase 47) + "waits_on" ----------
-- p may carry: task, category, due_date (ISO date or null), status, assigned_to + assigned_user,
-- repeat_every (or null), notes, waits_on (array of task numbers). Only the keys present are changed.
create or replace function public.task_edit(p_code text, p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  t public.admin_tasks; n public.admin_tasks;
  adm boolean := public.is_admin(); me uuid := auth.uid(); mine boolean;
  changes text[] := '{}'; v text; d date; closing boolean := false; reopening boolean := false;
  w text[]; added text[]; removed text[];
begin
  if not coalesce(public.can_edit('tasks'), false) then raise exception 'You need edit rights on Tasks'; end if;
  select * into t from public.admin_tasks where code = p_code for update;
  if not found or not coalesce(public.task_visible(t), false) then raise exception 'Task % not found', p_code; end if;
  if t.source = 'teacher' then raise exception 'Teacher requests are managed on the Teacher requests page'; end if;
  if t.code ~ '^D' then    -- closed before phase 47, under the old D-numbering: the records keep it as it is
    raise exception 'This task was closed in the older records and cannot be changed here. Add a new task instead.';
  end if;
  mine := coalesce(adm, false) or coalesce(t.created_by = me, false);   -- may change more than the status
  n := t;

  if p ? 'status' then
    v := trim(coalesce(p->>'status', ''));
    if v not in ('Not started', 'In progress', 'Ready', 'Waiting', 'Parked', 'On hold', 'Done') then
      raise exception 'Unknown status "%"', v;
    end if;
    if v is distinct from t.status or (v = 'Done') is distinct from t.is_done then
      n.status := v;
      if v = 'Done' and not t.is_done then
        closing := true; n.is_done := true; n.done_on := public.school_today();
        changes := array_append(changes, 'Marked done');
      elsif v <> 'Done' and t.is_done then
        reopening := true; n.is_done := false; n.done_on := null;
        changes := array_append(changes, ('Reopened (' || v || ')'));
      else
        changes := array_append(changes, ('Status: ' || coalesce(nullif(t.status, ''), '—') || ' → ' || v));
      end if;
    end if;
  end if;

  if p ? 'due_date' then
    if not mine then raise exception 'Only the person who created this task, or an admin, can change its due date'; end if;
    d := nullif(trim(coalesce(p->>'due_date', '')), '')::date;
    if d is distinct from t.due_date then
      n.due_date := d; n.due_text := coalesce(d::text, '—');
      changes := array_append(changes, ('Due: ' || coalesce(to_char(t.due_date, 'Mon DD'), nullif(t.due_text, ''), '—') || ' → ' || coalesce(to_char(d, 'Mon DD'), 'no date')));
    end if;
  end if;

  if p ? 'task' then
    if not mine then raise exception 'Only the person who created this task, or an admin, can change its text'; end if;
    v := trim(regexp_replace(coalesce(p->>'task', ''), '\s+', ' ', 'g'));
    if v = '' then raise exception 'The task text cannot be empty'; end if;
    if v is distinct from t.task then n.task := v; changes := array_append(changes, 'Text edited'); end if;
  end if;

  if p ? 'category' then
    if not mine then raise exception 'Only the person who created this task, or an admin, can change its department'; end if;
    v := trim(coalesce(p->>'category', ''));
    if v <> '' and v is distinct from t.category then
      n.category := v; changes := array_append(changes, ('Department: ' || coalesce(nullif(t.category, ''), '—') || ' → ' || v));
    end if;
  end if;

  if p ? 'notes' then
    if not mine then raise exception 'Only the person who created this task, or an admin, can change its notes'; end if;
    v := nullif(trim(coalesce(p->>'notes', '')), '');
    if v is distinct from t.notes then n.notes := v; changes := array_append(changes, 'Notes edited'); end if;
  end if;

  if p ? 'assigned_to' then
    if not coalesce(adm, false) then raise exception 'Only an admin can give a task to someone else'; end if;
    v := trim(coalesce(p->>'assigned_to', ''));
    if v <> '' and (v is distinct from t.assigned_to
                    or nullif(p->>'assigned_user', '')::uuid is distinct from t.assigned_user) then
      n.assigned_to := v; n.assigned_user := nullif(p->>'assigned_user', '')::uuid;
      changes := array_append(changes, ('Assigned to ' || v));
    end if;
  end if;

  if p ? 'repeat_every' then
    if not mine then raise exception 'Only the person who created this task, or an admin, can change how it repeats'; end if;
    v := nullif(trim(coalesce(p->>'repeat_every', '')), '');
    if v is not null and v not in ('daily', 'weekly', 'monthly', 'yearly') then raise exception 'Unknown repeat "%"', v; end if;
    if v is not null and t.source = 'TODO.md' then
      raise exception 'A task from the office records cannot repeat; add a new repeating task instead';
    end if;
    if v is distinct from t.repeat_every then
      n.repeat_every := v;
      if t.source in ('portal', 'recurring') then n.source := case when v is null then 'portal' else 'recurring' end; end if;
      changes := array_append(changes, (case when v is null then 'Repeat stopped' else 'Repeats ' || v end));
    end if;
  end if;

  if p ? 'waits_on' then
    if not mine then raise exception 'Only the person who created this task, or an admin, can change what it waits on'; end if;
    if jsonb_typeof(p->'waits_on') not in ('array', 'null') then raise exception 'waits_on must be a list of task numbers'; end if;
    select array_agg(x) into w from jsonb_array_elements_text(case when jsonb_typeof(p->'waits_on') = 'array' then p->'waits_on' else '[]'::jsonb end) x;
    if exists (select 1 from unnest(coalesce(w, '{}')) x where trim(ltrim(trim(x), '#')) = p_code) then
      raise exception 'A task cannot wait on itself';
    end if;
    w := public.task_codes_clean(w, p_code);
    if cardinality(w) > 10 then raise exception 'A task can wait on at most 10 others'; end if;
    foreach v in array w loop
      if not exists (select 1 from public.admin_tasks x where x.code = v and coalesce(public.task_visible(x), false)) then
        raise exception 'There is no task % in your list', v;
      end if;
      -- no circles: v must not already wait on this task, directly or through others
      if exists (with recursive r(code) as (
                   select v
                   union
                   select unnest(x.waits_on) from public.admin_tasks x join r on x.code = r.code)
                 select 1 from r where r.code = p_code) then
        raise exception 'Task % already waits on this task (directly or through another), so this one cannot wait on it', v;
      end if;
    end loop;
    select coalesce(array_agg(x), '{}') into added from unnest(w) x where not x = any(t.waits_on);
    select coalesce(array_agg(x), '{}') into removed from unnest(t.waits_on) x where not x = any(w);
    if cardinality(added) > 0 or cardinality(removed) > 0 then
      n.waits_on := w;
      if cardinality(added) > 0 then
        changes := array_append(changes, ('Waits on ' || array_to_string(array(select '#' || x from unnest(added) x), ', ')));
      end if;
      if cardinality(removed) > 0 then
        changes := array_append(changes, ('No longer waits on ' || array_to_string(array(select '#' || x from unnest(removed) x), ', ')));
      end if;
    end if;
  end if;

  if array_length(changes, 1) is null then return; end if;    -- nothing actually changed

  update public.admin_tasks set
    status = n.status, is_done = n.is_done, done_on = n.done_on, due_date = n.due_date, due_text = n.due_text,
    task = n.task, category = n.category, notes = n.notes, assigned_to = n.assigned_to, assigned_user = n.assigned_user,
    repeat_every = n.repeat_every, source = n.source, waits_on = n.waits_on,
    edit_pending = (t.source = 'TODO.md') or t.edit_pending, edited_at = now(), edited_by = me, updated_at = now()
   where code = p_code;

  perform public.task_note_add(p_code, 'change', array_to_string(changes, ' · '));
  if array_length(changes, 1) = 1 and changes[1] like 'Assigned to %' and n.assigned_user is not null then
    return;      -- the assignment trigger already tells the new person
  end if;
  perform public.task_alert(n,
    'Task ' || t.code || case when closing then ' done' when reopening then ' reopened' else ' updated' end || ' — ' || public.my_name(),
    array_to_string(changes, ' · ') || ' — ' || public.task_snippet(n.task));
end; $$;
revoke execute on function public.task_edit(text, jsonb) from public, anon;
grant execute on function public.task_edit(text, jsonb) to authenticated;

-- rows that already carry a list (a re-run): work out blocked_by again
update public.admin_tasks set waits_on = waits_on where cardinality(waits_on) > 0;

-- check: 2 columns, 2 triggers
select 'new admin_tasks columns' as item, count(*)::text as value from information_schema.columns
 where table_schema = 'public' and table_name = 'admin_tasks' and column_name in ('waits_on', 'blocked_by')
union all select 'wait triggers', count(*)::text from pg_trigger
 where tgname in ('admin_tasks_waits_before', 'admin_tasks_waits_after')
union all select 'tasks waiting now', count(*)::text from public.admin_tasks where cardinality(blocked_by) > 0;
