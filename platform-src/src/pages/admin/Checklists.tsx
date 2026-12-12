// Admin → Checklists (phase 58, President 2026-12-12). A checklist is a name ("Field trip slips",
// "Report cards handed out") and a list of students and/or teachers, each with a tick box.
//   * Ticking a name crosses it out and moves it to the end; unticking puts it back. Who ticked it
//     and when is kept (the database stamps it).
//   * Sort by name, grade or the order the names were added; ticked names always stay at the bottom.
//   * Pick names with a search, students by grade and teachers by the grade they teach; add or
//     remove names later.
//   * A staff login sees and changes only its own checklists; it can archive and restore but never
//     delete. The President (full admins) sees every checklist and can change, archive or delete any.
//     A full admin may share one of their own with the office, who can then see and tick it.
import { useEffect, useMemo, useState } from "react";
import { supabase, configMissing } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useUrlFlag, useUrlState } from "../../lib/urlState";

interface Checklist { id: number; name: string; owner_id: string; shared: boolean; sort_by: SortBy; archived_at: string | null; created_at: string; updated_at: string }
interface Item { id: number; checklist_id: number; student_id: string | null; teacher_id: string | null; added_at: string; checked_at: string | null; checked_by_name: string | null }
type SortBy = "name" | "grade" | "added";
interface Person { key: string; kind: "student" | "teacher"; id: string; name: string; grades: string[]; order: number }

const when = (ts: string) => new Date(ts).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const btn = "rounded-full border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-silver disabled:opacity-40";

export default function Checklists() {
  const { can, profile } = useAuth();
  const isAdmin = profile?.role === "admin";
  const canEdit = can("checklists", "edit");
  const me = profile?.id ?? null;
  const [lists, setLists] = useState<Checklist[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [gradeNames, setGradeNames] = useState<string[]>([]);
  const [owners, setOwners] = useState<Record<string, string>>({});
  const [selRaw, setSel] = useUrlState("id");
  const sel = selRaw ? Number(selRaw) : null;
  const [showArchived, setShowArchived] = useUrlFlag("archived");
  const [picker, setPicker] = useState<null | { mode: "new" } | { mode: "edit"; list: Checklist }>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rename, setRename] = useState<string | null>(null);

  async function load() {
    if (configMissing) return;
    const [{ data: l, error }, { data: it }] = await Promise.all([
      supabase.from("checklists").select("*").order("updated_at", { ascending: false }),
      supabase.from("checklist_items").select("id, checklist_id, student_id, teacher_id, added_at, checked_at, checked_by_name"),
    ]);
    if (error) setMsg(error.message.includes("checklists") ? "Checklists are not set up in this database yet (run platform_schema_phase58.sql)." : error.message);
    setLists((l as Checklist[]) ?? []);
    setItems((it as Item[]) ?? []);
  }
  useEffect(() => { load(); }, []);

  // the people a checklist can hold: current students (grade this year) and active teachers (grades they teach this year)
  useEffect(() => {
    if (configMissing) return;
    (async () => {
      const [{ data: st }, { data: te }, { data: gr }, { data: yr }] = await Promise.all([
        supabase.from("students").select("id, first_name, last_name, archived, enrollments ( grade_name, status, school_year )"),
        supabase.from("teachers").select("id, first_name, last_name, active, teacher_grades ( school_year_id, grades ( name ) )"),
        supabase.from("grades").select("name, level_order").eq("is_active", true).order("level_order"),
        supabase.from("school_years").select("id").eq("is_current", true).maybeSingle(),
      ]);
      const order = new Map(((gr as { name: string; level_order: number }[]) ?? []).map((g) => [g.name, g.level_order]));
      setGradeNames(((gr as { name: string }[]) ?? []).map((g) => g.name));
      const yearId = (yr as { id: number } | null)?.id ?? null;
      const out: Person[] = [];
      for (const s of (st as unknown as { id: string; first_name: string; last_name: string; archived: boolean; enrollments: { grade_name: string; status: string }[] }[]) ?? []) {
        if (s.archived) continue;
        const e = s.enrollments.find((x) => x.status === "active") ?? s.enrollments[0];
        const g = e?.grade_name ?? "";
        out.push({ key: "s" + s.id, kind: "student", id: s.id, name: `${s.first_name} ${s.last_name}`.trim(), grades: g ? [g] : [], order: order.get(g) ?? 99 });
      }
      for (const t of (te as unknown as { id: string; first_name: string; last_name: string; active: boolean; teacher_grades: { school_year_id: number; grades: { name: string } | null }[] }[]) ?? []) {
        if (!t.active) continue;
        const gs = [...new Set(t.teacher_grades.filter((x) => yearId == null || x.school_year_id === yearId).map((x) => x.grades?.name ?? "").filter(Boolean))]
          .sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99));
        out.push({ key: "t" + t.id, kind: "teacher", id: t.id, name: `${t.first_name} ${t.last_name}`.trim(), grades: gs, order: gs.length ? (order.get(gs[0]) ?? 99) : 99 });
      }
      setPeople(out);
    })();
  }, []);

  // whose list (the President sees the office's lists too)
  useEffect(() => {
    if (!isAdmin) return;
    const ids = [...new Set(lists.map((l) => l.owner_id))].filter((x) => x !== me);
    if (!ids.length) return;
    supabase.from("profiles").select("id, full_name, title, role").in("id", ids).then(({ data }) => {
      const m: Record<string, string> = {};
      for (const p of (data as { id: string; full_name: string; title: string | null; role: string }[]) ?? [])
        m[p.id] = p.title?.trim() || (p.role === "staff" ? "Office Staff" : p.full_name);
      setOwners(m);
    });
  }, [lists, isAdmin, me]);

  const byKey = useMemo(() => new Map(people.map((p) => [p.key, p])), [people]);
  const personOf = (i: Item) => byKey.get(i.student_id ? "s" + i.student_id : "t" + i.teacher_id);
  const itemsOf = (id: number) => items.filter((i) => i.checklist_id === id);
  const mayEdit = (l: Checklist) => isAdmin || (canEdit && l.owner_id === me);
  const mayTick = (l: Checklist) => !l.archived_at && (mayEdit(l) || (canEdit && l.shared));
  const active = lists.filter((l) => !l.archived_at);
  const archived = lists.filter((l) => l.archived_at);
  const cur = lists.find((l) => l.id === sel) ?? null;

  async function run<T>(fn: () => PromiseLike<{ error: { message: string } | null; data?: T }>) {
    setBusy(true); setMsg(null);
    const { error } = await fn();
    setBusy(false);
    if (error) { setMsg(error.message); return false; }
    return true;
  }
  async function tick(i: Item, on: boolean) {
    // show it at once; the database records who and when
    setItems((xs) => xs.map((x) => (x.id === i.id ? { ...x, checked_at: on ? new Date().toISOString() : null, checked_by_name: on ? (profile?.full_name ?? "") : null } : x)));
    await run(() => supabase.rpc("checklist_tick", { p_item: i.id, p_on: on }));
    load();
  }
  async function patch(l: Checklist, p: Partial<Checklist>) {
    if (await run(() => supabase.from("checklists").update(p).eq("id", l.id))) load();
  }
  async function remove(l: Checklist) {
    if (!confirm(`Delete the checklist "${l.name}" and its ${itemsOf(l.id).length} names for good?\n\nThis cannot be undone. (Archive keeps it instead.)`)) return;
    if (await run(() => supabase.from("checklists").delete().eq("id", l.id))) { setSel(""); load(); }
  }
  // the picker's OK: a new checklist, or the names added/removed on an existing one
  async function savePicked(name: string, keys: Set<string>) {
    const toRow = (k: string) => (k.startsWith("s") ? { student_id: k.slice(1) } : { teacher_id: k.slice(1) });
    if (picker?.mode === "new") {
      setBusy(true); setMsg(null);
      const { data, error } = await supabase.from("checklists").insert({ name: name.trim(), owner_id: me }).select("id").single();
      if (error || !data) { setBusy(false); return setMsg(error?.message ?? "Could not create it"); }
      const id = (data as { id: number }).id;
      if (keys.size) {
        const { error: e2 } = await supabase.from("checklist_items").insert([...keys].map((k) => ({ checklist_id: id, ...toRow(k) })));
        if (e2) setMsg(e2.message);
      }
      setBusy(false); setPicker(null); setSel(String(id)); load();
      return;
    }
    if (picker?.mode !== "edit") return;
    const l = picker.list;
    const have = itemsOf(l.id);
    const haveKeys = new Set(have.map((i) => (i.student_id ? "s" + i.student_id : "t" + i.teacher_id)));
    const add = [...keys].filter((k) => !haveKeys.has(k));
    const drop = have.filter((i) => !keys.has(i.student_id ? "s" + i.student_id : "t" + i.teacher_id)).map((i) => i.id);
    setBusy(true); setMsg(null);
    if (add.length) { const { error } = await supabase.from("checklist_items").insert(add.map((k) => ({ checklist_id: l.id, ...toRow(k) }))); if (error) setMsg(error.message); }
    if (drop.length) { const { error } = await supabase.from("checklist_items").delete().in("id", drop); if (error) setMsg(error.message); }
    if (name.trim() && name.trim() !== l.name) await supabase.from("checklists").update({ name: name.trim() }).eq("id", l.id);
    setBusy(false); setPicker(null); load();
  }

  // one checklist's names: open ones first (in the chosen order), ticked ones at the end (in the order ticked)
  function ordered(l: Checklist) {
    const its = itemsOf(l.id);
    const nm = (i: Item) => personOf(i)?.name ?? "";
    const cmp = (a: Item, b: Item) => {
      if (l.sort_by === "added") return a.added_at.localeCompare(b.added_at) || a.id - b.id;
      if (l.sort_by === "grade") return (personOf(a)?.order ?? 99) - (personOf(b)?.order ?? 99) || nm(a).localeCompare(nm(b));
      return nm(a).localeCompare(nm(b));
    };
    return [
      ...its.filter((i) => !i.checked_at).sort(cmp),
      ...its.filter((i) => i.checked_at).sort((a, b) => a.checked_at!.localeCompare(b.checked_at!) || cmp(a, b)),
    ];
  }

  const listCard = (l: Checklist) => {
    const its = itemsOf(l.id);
    const done = its.filter((i) => i.checked_at).length;
    const pct = its.length ? Math.round((done / its.length) * 100) : 0;
    const on = l.id === sel;
    return (
      <button key={l.id} type="button" onClick={() => setSel(on ? "" : String(l.id))}
        className={`view-ok block w-full rounded-xl border p-3 text-left shadow-sm transition ${on ? "border-navy bg-navy/5 ring-2 ring-navy/20" : "border-gray-200 bg-white hover:border-royal"}`}>
        <div className="flex items-start gap-2">
          <span className="flex-1 font-semibold text-navy">{l.name}</span>
          {l.owner_id !== me && <span className="whitespace-nowrap rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">{isAdmin ? owners[l.owner_id] ?? "Office" : "From the President"}</span>}
          {l.shared && <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700" title="Shared with the office">Shared</span>}
        </div>
        <div className="mt-2 flex items-center gap-2 text-xs text-gray-500">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-gray-100"><div className="h-full bg-emerald-brand" style={{ width: pct + "%" }} /></div>
          <span className="whitespace-nowrap">{done} of {its.length} done</span>
        </div>
      </button>
    );
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-navy">Checklists</h1>
          <p className="text-xs text-gray-500">{isAdmin
            ? "Tick-lists of students and teachers. You see every checklist, the office's included, and only you can delete one."
            : "Your tick-lists of students and teachers. Archive one when you are done with it."}</p>
        </div>
        {canEdit && <button onClick={() => { setPicker({ mode: "new" }); setMsg(null); }} className="rounded-full bg-navy px-4 py-2 text-sm font-semibold text-white hover:bg-royal">+ New checklist</button>}
      </div>
      {msg && <div className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{msg}</div>}

      <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
        <div className="space-y-2">
          {active.map(listCard)}
          {!active.length && !configMissing && <p className="rounded-xl border border-dashed border-gray-300 bg-white p-5 text-center text-sm text-gray-400">No checklists yet.{canEdit ? " Click + New checklist." : ""}</p>}
          {archived.length > 0 && (
            <div className="pt-2">
              <button type="button" onClick={() => setShowArchived(!showArchived)} className="view-ok text-xs font-semibold text-royal hover:underline">
                {showArchived ? "▾" : "▸"} Archived ({archived.length})
              </button>
              {showArchived && <div className="mt-2 space-y-2 opacity-80">{archived.map(listCard)}</div>}
            </div>
          )}
        </div>

        <div>
          {!cur && <p className="hidden rounded-xl border border-dashed border-gray-300 bg-white p-8 text-center text-sm text-gray-400 lg:block">Pick a checklist on the left.</p>}
          {cur && (() => {
            const its = ordered(cur);
            const done = its.filter((i) => i.checked_at).length;
            const edit = mayEdit(cur), tk = mayTick(cur);
            return (
              <section className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-center gap-2">
                  {rename != null && edit ? (
                    <form onSubmit={(e) => { e.preventDefault(); if (rename.trim()) patch(cur, { name: rename.trim() }); setRename(null); }} className="flex flex-1 gap-2">
                      <input autoFocus value={rename} onChange={(e) => setRename(e.target.value)} maxLength={200} className="flex-1 rounded-lg border border-gray-300 px-2 py-1 text-sm" />
                      <button className={btn}>Save</button>
                      <button type="button" onClick={() => setRename(null)} className={btn}>Cancel</button>
                    </form>
                  ) : (
                    <h2 className="flex-1 font-display text-xl font-semibold text-navy">
                      {cur.name}
                      {edit && !cur.archived_at && <button type="button" onClick={() => setRename(cur.name)} className="ml-2 align-middle text-xs font-normal text-royal hover:underline">rename</button>}
                    </h2>
                  )}
                  <span className="text-sm text-gray-500">{done} of {its.length} done</span>
                </div>
                {cur.archived_at && <p className="mt-2 rounded-lg bg-gray-100 px-3 py-1.5 text-xs text-gray-600">Archived {when(cur.archived_at)}. Restore it to tick or change names.</p>}
                {!edit && tk && <p className="mt-2 rounded-lg bg-sky-50 px-3 py-1.5 text-xs text-sky-800">Shared with you by the President: you can tick names here.</p>}

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <label className="view-ok flex items-center gap-1.5 text-xs text-gray-500">Sort
                    <select value={cur.sort_by} disabled={!edit} onChange={(e) => patch(cur, { sort_by: e.target.value as SortBy })}
                      className="view-ok rounded border border-gray-300 px-2 py-1 text-xs text-gray-700">
                      <option value="name">By name</option>
                      <option value="grade">By grade</option>
                      <option value="added">Order added</option>
                    </select>
                  </label>
                  {edit && !cur.archived_at && <button disabled={busy} onClick={() => setPicker({ mode: "edit", list: cur })} className={btn}>Add or remove names</button>}
                  {isAdmin && cur.owner_id === me && !cur.archived_at && (
                    <button disabled={busy} onClick={() => patch(cur, { shared: !cur.shared })} className={btn}
                      title="The office can see and tick a shared checklist, but not change or delete it">{cur.shared ? "Stop sharing with office" : "Share with office"}</button>
                  )}
                  {edit && (cur.archived_at
                    ? <button disabled={busy} onClick={() => patch(cur, { archived_at: null })} className={btn}>Restore</button>
                    : <button disabled={busy} onClick={() => patch(cur, { archived_at: new Date().toISOString() })} className={btn}>Archive</button>)}
                  {isAdmin && <button disabled={busy} onClick={() => remove(cur)} className="ml-auto rounded-full border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-40">Delete</button>}
                </div>

                <ul className="mt-3 divide-y divide-gray-100">
                  {its.map((i) => {
                    const p = personOf(i);
                    return (
                      <li key={i.id} className="flex items-start gap-3 py-2">
                        <input type="checkbox" checked={!!i.checked_at} disabled={!tk || busy} onChange={(e) => tick(i, e.target.checked)}
                          className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer accent-emerald-600" aria-label={`Tick ${p?.name ?? "this name"}`} />
                        <div className="min-w-0 flex-1" title={i.checked_at ? `Ticked by ${i.checked_by_name || "someone"} · ${when(i.checked_at)}` : undefined}>
                          <span className={`text-sm ${i.checked_at ? "text-gray-400 line-through" : "text-gray-800"}`}>{p?.name ?? (i.student_id ? "A student no longer listed" : "A teacher no longer listed")}</span>
                          <span className="ml-2 text-[11px] text-gray-400">{p?.kind === "teacher" ? `Teacher${p.grades.length ? " · " + p.grades.join(", ") : ""}` : p?.grades[0] ?? ""}</span>
                          {i.checked_at && <div className="text-[11px] text-gray-400">✓ {i.checked_by_name || "ticked"} · {when(i.checked_at)}</div>}
                        </div>
                      </li>
                    );
                  })}
                  {!its.length && <li className="py-4 text-center text-sm text-gray-400">No names yet.{edit ? " Click Add or remove names." : ""}</li>}
                </ul>
              </section>
            );
          })()}
        </div>
      </div>

      {picker && (
        <Picker title={picker.mode === "new" ? "New checklist" : "Add or remove names"} people={people} gradeNames={gradeNames} busy={busy}
          initialName={picker.mode === "edit" ? picker.list.name : ""}
          initial={picker.mode === "edit" ? new Set(itemsOf(picker.list.id).map((i) => (i.student_id ? "s" + i.student_id : "t" + i.teacher_id))) : new Set()}
          onCancel={() => setPicker(null)} onOk={savePicked} />
      )}
    </div>
  );
}

// ---------------- choose students and teachers ----------------
function Picker({ title, people, gradeNames, initial, initialName, busy, onCancel, onOk }: {
  title: string; people: Person[]; gradeNames: string[]; initial: Set<string>; initialName: string; busy: boolean;
  onCancel: () => void; onOk: (name: string, keys: Set<string>) => void;
}) {
  const [name, setName] = useState(initialName);
  const [kind, setKind] = useState<"student" | "teacher">("student");
  const [grade, setGrade] = useState("");
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set(initial));
  const [err, setErr] = useState<string | null>(null);
  const shown = people
    .filter((p) => p.kind === kind && (!grade || p.grades.includes(grade)) && (!q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase())))
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  const toggle = (k: string) => setPicked((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const allOn = shown.length > 0 && shown.every((p) => picked.has(p.key));
  const nS = [...picked].filter((k) => k.startsWith("s")).length, nT = picked.size - nS;
  const chip = (on: boolean) => `rounded-full px-3 py-1 text-xs font-semibold ${on ? "bg-navy text-white" : "bg-silver text-gray-600 hover:bg-gray-200"}`;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={() => !busy && onCancel()}>
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold text-navy">{title}</h2>
          <button onClick={onCancel} className="text-gray-400 hover:text-navy">✕</button>
        </div>
        <label className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">Name of the checklist
          <input autoFocus={!initialName} value={name} onChange={(e) => setName(e.target.value)} maxLength={200} placeholder="e.g. Field trip permission slips"
            className="mt-1 w-full rounded-lg border border-gray-300 p-2 text-sm font-normal normal-case tracking-normal text-gray-800" />
        </label>
        <div className="mt-3 flex gap-1.5">
          <button type="button" onClick={() => { setKind("student"); setGrade(""); }} className={chip(kind === "student")}>Students</button>
          <button type="button" onClick={() => { setKind("teacher"); setGrade(""); }} className={chip(kind === "teacher")}>Teachers</button>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search names…" className="ml-auto w-36 rounded-lg border border-gray-300 px-2 py-1 text-xs sm:w-44" />
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button type="button" onClick={() => setGrade("")} className={chip(grade === "")}>{kind === "student" ? "All grades" : "Any grade"}</button>
          {gradeNames.map((g) => <button key={g} type="button" onClick={() => setGrade(g)} className={chip(grade === g)}>{g}</button>)}
        </div>
        <div className="mt-2 flex items-center justify-between text-xs">
          <span className="text-gray-500">{shown.length} shown{kind === "teacher" && grade ? ` (teach ${grade})` : ""}</span>
          {shown.length > 0 && (
            <button type="button" onClick={() => setPicked((s) => { const n = new Set(s); shown.forEach((p) => (allOn ? n.delete(p.key) : n.add(p.key))); return n; })}
              className="font-semibold text-royal hover:underline">{allOn ? "Clear all shown" : "Select all shown"}</button>
          )}
        </div>
        <ul className="mt-2 h-[45vh] divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200">   {/* fixed height: the dialog does not jump when the filter changes */}
          {shown.map((p) => (
            <li key={p.key}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-silver/50">
                <input type="checkbox" checked={picked.has(p.key)} onChange={() => toggle(p.key)} className="h-4 w-4 accent-emerald-600" />
                <span className="flex-1 text-sm text-gray-800">{p.name}</span>
                <span className="text-[11px] text-gray-400">{p.grades.join(", ")}</span>
              </label>
            </li>
          ))}
          {!shown.length && <li className="px-3 py-6 text-center text-sm text-gray-400">Nobody matches.</li>}
        </ul>
        {err && <p className="mt-2 text-xs text-red-600">{err}</p>}
        <div className="mt-3 flex items-center gap-2">
          <span className="flex-1 text-xs text-gray-500">{nS} student{nS === 1 ? "" : "s"}, {nT} teacher{nT === 1 ? "" : "s"} selected</span>
          <button type="button" onClick={onCancel} className={btn}>Cancel</button>
          <button type="button" disabled={busy} onClick={() => { if (!name.trim()) return setErr("Give the checklist a name."); onOk(name, picked); }}
            className="rounded-full bg-navy px-5 py-1.5 text-sm font-semibold text-white hover:bg-royal disabled:opacity-40">{busy ? "Saving…" : "OK"}</button>
        </div>
      </div>
    </div>
  );
}
