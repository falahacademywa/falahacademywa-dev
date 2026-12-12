import { useEffect, useMemo, useState } from "react";
import { supabase, configMissing } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { presetRange, type Preset } from "../../lib/reports";
import { DateMenu, MultiSelect, StudentSelect, SearchBox, FilterTags } from "../../components/ReportControls";
import { useUrlState } from "../../lib/urlState";

// Red Comet → Messages (phase 44, President 2026-11-10): an inbox.
//   Since phase 56 (President 2026-12-09) Claude sorts every message as it saves it: Needs action
//   (Claude writes the reply draft at the same time) or No action needed, with a one-line reason.
//   Tabs: Needs action (drafts to review, being drafted, not sorted yet) · No action needed ·
//   To post (approved; Claude posts it in Buzz) · Replied · All
//   Since phase 57 (President 2026-12-11) a needs-action message has a type, picked with the chips
//   under the tabs: 📋 Instructions (something for the school to follow; the draft is the Principal's
//   reply) or 📝 Questions & homework from the curriculum (the draft is in the child's voice, the
//   child's own answer left in [square brackets] for the office to ask and fill in).
//   One filter bar (search, subject, student by grade, teacher, dates) with removable filter tags.
//   List on the left, the open message on the right with its reply box; under it, the earlier
//   answered or ignored messages for the same student and subject as a carousel (collapsed).
// Claude saves the messages from Buzz (scripts/redcomet-messages.py), drafts the replies asked for,
// and posts approved replies in Buzz with the President signed in. Kept for the whole school year.
// 2026-12-12: tab, type and filters live in the address (Back keeps them); browsing controls are view-ok
interface Msg {
  id: number; student_id: string | null; subject: string; activity: string | null; from_name: string | null;
  kind: string; title: string | null; body: string; sent_at: string; status: Status; request_note: string | null;
  reply_draft: string | null; reply_text: string | null; approved_at: string | null; replied_at: string | null; replied_by: string | null;
  action: "reply" | "none" | null; action_reason: string | null;   // phase 56: how Claude sorted it, and why
  action_type: AType | null;                                        // phase 57: which kind of action
  students: { first_name: string; last_name: string; enrollments: { grade_name: string; status: string }[] } | null;
}
type Status = "new" | "draft_requested" | "draft_ready" | "approved" | "replied" | "no_reply";
type AType = "instruction" | "question";
const TYPES: Record<AType, { label: string; short: string; icon: string; cls: string; on: string }> = {
  instruction: { label: "Instructions", short: "Instruction", icon: "📋", cls: "bg-sky-100 text-sky-800", on: "border-sky-700 bg-sky-700 text-white" },
  question: { label: "Questions & homework", short: "Question / homework", icon: "📝", cls: "bg-violet-100 text-violet-800", on: "border-violet-700 bg-violet-700 text-white" },
};
const BADGE: Record<Status, { label: string; dot: string; cls: string }> = {
  new: { label: "Not sorted yet", dot: "bg-red-500", cls: "bg-red-100 text-red-700" },
  draft_requested: { label: "Claude is drafting", dot: "bg-purple-500", cls: "bg-purple-100 text-purple-800" },
  draft_ready: { label: "Draft to review", dot: "bg-amber-500", cls: "bg-amber-100 text-amber-800" },
  approved: { label: "To post", dot: "bg-blue-500", cls: "bg-blue-100 text-blue-700" },
  replied: { label: "Replied", dot: "bg-emerald-500", cls: "bg-emerald-50 text-emerald-deep" },
  no_reply: { label: "No action needed", dot: "bg-gray-400", cls: "bg-gray-200 text-gray-600" },
};
type Tab = "needs" | "none" | "post" | "replied" | "all";
const TABS: { key: Tab; label: string; st: Status[] }[] = [
  { key: "needs", label: "Needs action", st: ["draft_ready", "new", "draft_requested"] },
  { key: "none", label: "No action needed", st: ["no_reply"] },
  { key: "post", label: "To post", st: ["approved"] },
  { key: "replied", label: "Replied", st: ["replied"] },
  { key: "all", label: "All", st: ["new", "draft_requested", "draft_ready", "approved", "replied", "no_reply"] },
];
// where a message sits now: needs action (anything still to answer) or no action needed
const sortedAs = (st: Status): "reply" | "none" => (st === "no_reply" ? "none" : "reply");
const SUBJECTS = ["Language Arts", "Math", "Science", "Other"];
const DATES: [Preset, string][] = [["week", "This week"], ["month", "This month"], ["3months", "Last 3 months"], ["year", "School year"], ["custom", "Custom dates"]];
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export default function RedCometMessages() {
  const { can, profile } = useAuth();
  const canEdit = profile?.role === "admin" || can("redcomet", "edit");
  // dates: ?range=<preset>, plus ?from=&to= for custom dates; subjects comma-separated, teachers "|"-separated
  const [presetRaw, setPreset] = useUrlState("range", "year");
  const [fromRaw, setFrom] = useUrlState("from");
  const [toRaw, setTo] = useUrlState("to");
  const range = useMemo(() => {
    const preset = presetRaw as Preset;
    if (preset !== "custom") return { preset, ...presetRange(preset) };
    const def = presetRange("year");
    return { preset, from: fromRaw || def.from, to: toRaw || def.to };
  }, [presetRaw, fromRaw, toRaw]);
  const setRange = (v: { preset: Preset; from: string; to: string }) => {
    setPreset(v.preset);
    setFrom(v.preset === "custom" ? v.from : "");
    setTo(v.preset === "custom" ? v.to : "");
  };
  const [rows, setRows] = useState<Msg[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tabRaw, setTabRaw] = useUrlState("tab", "needs");
  const tab: Tab = TABS.some((t) => t.key === tabRaw) ? (tabRaw as Tab) : "needs";
  const setTab = (v: Tab) => setTabRaw(v);
  const [q, setQ] = useUrlState("q");
  const [subjectRaw, setSubjectRaw] = useUrlState("subject");
  const subjects = useMemo(() => (subjectRaw ? subjectRaw.split(",") : []), [subjectRaw]);
  const setSubjects = (v: string[]) => setSubjectRaw(v.join(","));
  const [student, setStudent] = useUrlState("student");
  const [teacherRaw, setTeacherRaw] = useUrlState("teacher");
  const teachersSel = useMemo(() => (teacherRaw ? teacherRaw.split("|") : []), [teacherRaw]);
  const setTeachersSel = (v: string[]) => setTeacherRaw(v.join("|"));
  const [sel, setSel] = useState<number | null>(null);
  const [atypeRaw, setAtypeRaw] = useUrlState("type");   // phase 57 type chips (not on No action needed)
  const atype: AType | "unset" | "" = atypeRaw === "instruction" || atypeRaw === "question" || atypeRaw === "unset" ? atypeRaw : "";
  const setAtype = (v: AType | "unset" | "") => setAtypeRaw(v);

  async function load() {
    if (configMissing) return;
    const to = new Date(range.to + "T00:00:00"); to.setDate(to.getDate() + 1);
    const { data, error } = await supabase.from("redcomet_messages")
      .select("*, students ( first_name, last_name, enrollments ( grade_name, status ) )")
      .gte("sent_at", new Date(range.from + "T00:00:00").toISOString()).lt("sent_at", to.toISOString())
      .order("sent_at", { ascending: false }).limit(2000);
    if (error) { setErr("Could not load: " + error.message + (error.message.includes("redcomet_messages") ? " - run platform_schema_phase44.sql" : "")); setRows([]); return; }
    setErr(null); setRows((data as unknown as Msg[]) ?? []);
  }
  useEffect(() => { load(); }, [range.from, range.to]);

  const grade = (m: Msg) => (m.students?.enrollments.find((e) => e.status === "active") ?? m.students?.enrollments[0])?.grade_name ?? "";
  const name = (m: Msg) => (m.students ? `${m.students.first_name} ${m.students.last_name}` : "School-wide");
  const byGrade = useMemo(() => {
    const g = new Map<string, Map<string, string>>();
    (rows ?? []).filter((r) => r.student_id).forEach((r) => { const k = grade(r) || "—"; if (!g.has(k)) g.set(k, new Map()); g.get(k)!.set(r.student_id!, name(r)); });
    return [...g.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [rows]);
  const teachers = useMemo(() => [...new Set((rows ?? []).map((r) => r.from_name ?? "").filter(Boolean))].sort(), [rows]);
  const filtered = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (rows ?? []).filter((r) => (!subjects.length || subjects.includes(r.subject)) && (!student || r.student_id === student) && (!teachersSel.length || teachersSel.includes(r.from_name ?? ""))
      && (!n || [r.body, r.title, r.activity, r.from_name, name(r), r.reply_draft, r.reply_text].some((x) => (x ?? "").toLowerCase().includes(n))));
  }, [rows, subjects, student, teachersSel, q]);
  const inTab = (t: Tab) => filtered.filter((r) => TABS.find((x) => x.key === t)!.st.includes(r.status));
  const typeOn = tab === "none" ? "" : atype;
  const isType = (r: Msg, t: AType | "unset") => (t === "unset" ? !r.action_type : r.action_type === t);
  const list = inTab(tab).filter((r) => !typeOn || isType(r, typeOn));
  const current = (rows ?? []).find((r) => r.id === sel) ?? null;
  // on a computer the first message opens by itself; on a phone the list shows first
  useEffect(() => {
    if (window.innerWidth >= 1024 && (!current || !list.some((r) => r.id === current.id))) setSel(list[0]?.id ?? null);
  }, [tab, rows, subjects, student, teachersSel, q, atype]);

  const tags: { label: string; clear: () => void }[] = [
    ...(range.preset !== "year" ? [{ label: range.preset === "custom" ? `${range.from} – ${range.to}` : DATES.find(([p]) => p === range.preset)![1], clear: () => setRange({ preset: "year", ...presetRange("year") }) }] : []),
    ...subjects.map((x) => ({ label: x, clear: () => setSubjects(subjects.filter((y) => y !== x)) })),
    ...(student ? [{ label: byGrade.flatMap(([, m]) => [...m.entries()]).find(([id]) => id === student)?.[1] ?? "Student", clear: () => setStudent("") }] : []),
    ...teachersSel.map((x) => ({ label: x, clear: () => setTeachersSel(teachersSel.filter((y) => y !== x)) })),
    ...(q ? [{ label: `"${q}"`, clear: () => setQ("") }] : []),
  ];

  async function save(m: Msg, patch: Partial<Msg>) {
    const { error } = await supabase.from("redcomet_messages").update(patch).eq("id", m.id);
    if (error) return setErr("Could not save: " + error.message);
    load();
  }

  return (
    <div className="max-w-6xl">
      <h1 className="font-display text-2xl font-semibold text-navy">Red Comet Messages</h1>
      <p className="mb-3 mt-1 text-sm text-gray-500">From the Red Comet teachers, saved by Claude from Buzz and sorted in two: <b>Needs action</b> comes with Claude's reply draft for you to check, change and approve; <b>No action needed</b> is for reading only. Needs action has two types: <b>📋 Instructions</b> (something for the school to follow; the draft is your reply) and <b>📝 Questions &amp; homework</b> from the curriculum (the draft is in the child's voice, with the child's own answer left in [square brackets] for you to ask and fill in). Claude posts approved replies in Buzz at the next session.</p>

      {/* tabs */}
      <div className="view-ok mb-3 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-gray-200">
        {TABS.map((t) => {
          const n = inTab(t.key).length;
          return (
            <button key={t.key} onClick={() => setTab(t.key)}
              className={`-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm ${tab === t.key ? "border-navy font-semibold text-navy" : "border-transparent text-gray-500 hover:text-navy"}`}>
              {t.label}
              <span className={`rounded-full px-1.5 text-[11px] font-semibold ${t.key === "needs" && n ? "bg-red-100 text-red-700" : "bg-gray-100 text-gray-500"}`}>{n}</span>
            </button>
          );
        })}
      </div>

      {/* phase 57: the two types of action (counted within the open tab) */}
      {tab !== "none" && rows && (() => {
        const base = inTab(tab);
        const unset = base.filter((r) => isType(r, "unset")).length;
        const chip = (k: AType | "unset" | "", label: string, n: number, on: string) => (
          <button key={k || "all"} onClick={() => setAtype(atype === k ? "" : k)}
            className={`rounded-full border px-3 py-1 text-xs font-semibold ${atype === k ? on : "border-gray-300 bg-white text-gray-600 hover:bg-silver"} ${!n && atype !== k ? "opacity-50" : ""}`}>
            {label} <span className="opacity-70">{n}</span>
          </button>
        );
        return (
          <div className="view-ok mb-3 flex flex-wrap items-center gap-2">
            <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-gray-400">Type</span>
            {chip("", "All", base.length, "border-navy bg-navy text-white")}
            {(Object.keys(TYPES) as AType[]).map((k) => chip(k, `${TYPES[k].icon} ${TYPES[k].label}`, base.filter((r) => isType(r, k)).length, TYPES[k].on))}
            {(unset > 0 || atype === "unset") && chip("unset", "Type not set", unset, "border-gray-600 bg-gray-600 text-white")}
          </div>
        );
      })()}

      {/* one filter bar (same as the reports) */}
      <div className="view-ok mb-3">
        <div className="flex flex-wrap items-center gap-2">
          <SearchBox value={q} onChange={setQ} placeholder="Search messages and replies" />
          <DateMenu {...range} onChange={setRange} presets={DATES} />
          <MultiSelect label="Subject" options={SUBJECTS.map((x) => ({ key: x, label: x }))} value={subjects} onChange={setSubjects} />
          <StudentSelect value={student} onChange={setStudent} groups={byGrade.map(([g, m]) => [g, [...m.entries()].sort((x, y) => x[1].localeCompare(y[1]))] as [string, [string, string][]])} />
          <MultiSelect label="Teacher" options={teachers.map((x) => ({ key: x, label: x }))} value={teachersSel} onChange={setTeachersSel} />
        </div>
        <FilterTags tags={tags} />
      </div>

      {err && <div className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{err}</div>}
      {rows === null ? <p className="text-sm text-gray-400">Loading…</p> : (
        <div className="grid overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          {/* list */}
          <div className={`max-h-[72vh] overflow-y-auto lg:border-r lg:border-gray-200 ${current ? "hidden lg:block" : ""}`}>
            {list.map((m) => (
              <button key={m.id} onClick={() => setSel(m.id)}
                className={`view-ok block w-full border-b border-gray-100 px-3 py-2.5 text-left last:border-0 ${m.id === sel ? "border-l-4 border-l-royal bg-silver/70" : "hover:bg-silver/40"}`}>
                <div className="flex items-center gap-2">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${BADGE[m.status].dot}`} title={BADGE[m.status].label} />
                  <span className="truncate font-semibold text-navy">{name(m)}</span>
                  {grade(m) && <span className="shrink-0 text-[11px] text-gray-400">{grade(m)}</span>}
                  <span className="ml-auto shrink-0 text-[11px] text-gray-400">{day(m.sent_at)}</span>
                </div>
                <div className="ml-4 flex items-center gap-2 text-xs text-gray-500">
                  {m.action_type && m.status !== "no_reply" && <span className="shrink-0" title={TYPES[m.action_type].short}>{TYPES[m.action_type].icon}</span>}
                  <span className="truncate">{m.subject}{m.activity ? ` · ${m.activity}` : ""}</span>
                  {(tab === "needs" || tab === "all") && <span className={`ml-auto shrink-0 rounded-full px-1.5 text-[10px] font-semibold ${BADGE[m.status].cls}`}>{BADGE[m.status].label}</span>}
                </div>
                <div className="ml-4 truncate text-xs text-gray-600">{m.body}</div>
                {m.action_reason && <div className="ml-4 truncate text-[11px] italic text-gray-400">↳ {m.action_reason}</div>}
              </button>
            ))}
            {!list.length && <p className="p-8 text-center text-sm text-gray-400">{typeOn ? "No messages of this type here." : tab === "needs" ? "Nothing needs action right now." : "No messages here."}</p>}
          </div>
          {/* reading pane */}
          <div className={`min-h-[20rem] ${current ? "" : "hidden lg:block"}`}>
            {current
              ? <Reader key={current.id} m={current} name={name(current)} grade={grade(current)} canEdit={canEdit} onSave={(p) => save(current, p)} onBack={() => setSel(null)} />
              : <p className="p-10 text-center text-sm text-gray-400">Choose a message on the left.</p>}
          </div>
        </div>
      )}
    </div>
  );
}

function Reader({ m, name, grade, canEdit, onSave, onBack }: { m: Msg; name: string; grade: string; canEdit: boolean; onSave: (p: Partial<Msg>) => void; onBack: () => void }) {
  const [draft, setDraft] = useState(m.reply_draft ?? "");
  const [note, setNote] = useState(m.request_note ?? "");
  const [redo, setRedo] = useState(false);       // "Ask Claude to redo": shows the note box first
  useEffect(() => { setDraft(m.reply_draft ?? ""); setNote(m.request_note ?? ""); setRedo(false); }, [m.reply_draft, m.request_note]);
  const b = BADGE[m.status];
  const btn = "rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-40";
  const noteBox = (placeholder: string) => (
    <label className="block text-xs font-semibold text-gray-600">Note for Claude: what the reply should say (optional)
      <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={placeholder}
        className="mt-1 w-full rounded-lg border border-gray-300 px-2 py-1.5 text-sm font-normal text-gray-800" />
    </label>
  );
  const moved = m.action && m.action !== sortedAs(m.status);
  return (
    <div className="p-4">
      <button onClick={onBack} className="view-ok mb-2 text-xs font-semibold text-royal lg:hidden">‹ Back to the list</button>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-display text-lg font-semibold text-navy">{name}</span>
        {grade && <span className="text-sm text-gray-400">{grade}</span>}
        <span className="rounded-full bg-silver px-2 py-0.5 text-[11px] font-semibold text-navy">{m.subject}</span>
        <span className={`ml-auto rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${b.cls}`}>{b.label}</span>
      </div>
      <div className="mt-0.5 text-xs text-gray-500">{m.from_name ?? "Red Comet"} · {when(m.sent_at)}{m.activity ? ` · ${m.activity}` : ""}</div>
      <div className="mt-3 whitespace-pre-wrap rounded-lg bg-silver/60 p-3 text-sm text-gray-800">{m.title && <b>{m.title}: </b>}{m.body}</div>

      {/* how Claude sorted it, and why */}
      {m.action && (
        <div className={`mt-2 rounded-lg px-3 py-2 text-xs ${m.action === "reply" ? "bg-amber-50 text-amber-900" : "bg-gray-100 text-gray-700"}`}>
          <b>Claude: {m.action === "reply" ? "needs action" : "no action needed"}{m.action === "reply" && m.action_type ? ` · ${TYPES[m.action_type].icon} ${TYPES[m.action_type].short}` : ""}</b>
          {m.action_reason ? ` — ${m.action_reason}` : ""}
          {moved && <span className="text-gray-500"> · moved by the office</span>}
        </div>
      )}
      {/* phase 57: the type of action, which the office can change */}
      {canEdit && m.status !== "replied" && m.status !== "new" && sortedAs(m.status) === "reply" && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="font-semibold text-gray-500">Type:</span>
          {(Object.keys(TYPES) as AType[]).map((k) => (
            <button key={k} onClick={() => m.action_type !== k && onSave({ action_type: k })}
              className={`rounded-full border px-2.5 py-0.5 font-semibold ${m.action_type === k ? TYPES[k].on : "border-gray-300 bg-white text-gray-600 hover:bg-silver"}`}>
              {TYPES[k].icon} {TYPES[k].short}
            </button>
          ))}
          {!m.action_type && <span className="text-gray-400">not set yet</span>}
        </div>
      )}

      {m.status === "replied" && (
        <div className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm">
          <div className="mb-1 text-[11px] font-bold uppercase text-emerald-deep">Our reply · {m.replied_at ? when(m.replied_at) : ""}{m.replied_by ? ` · ${m.replied_by}` : ""}</div>
          <div className="whitespace-pre-wrap text-gray-800">{m.reply_text}</div>
        </div>
      )}

      {canEdit && m.status !== "replied" && (
        <div className="mt-3 space-y-2">
          {/* not sorted yet (saved before phase 56), or moved to No action needed */}
          {(m.status === "new" || m.status === "no_reply") && (
            <>
              {m.status === "no_reply" && <p className="text-xs text-gray-500">Nothing to do. If it does need an answer, ask Claude for a draft or write it yourself.</p>}
              {noteBox("Thank her; we'll redo page 12 on Monday")}
              <div className="flex flex-wrap gap-2">
                {m.reply_draft
                  ? <button onClick={() => onSave({ status: "draft_ready" })} className={`${btn} bg-navy text-white`}>Back to Needs action, with Claude's draft</button>
                  : <button onClick={() => onSave({ status: "draft_requested", request_note: note.trim() || null })} className={`${btn} bg-purple-700 text-white`}>Ask Claude to draft</button>}
                {!m.reply_draft && <button onClick={() => onSave({ status: "draft_ready", reply_draft: "" })} className={`${btn} border border-gray-300 bg-white text-gray-700`}>Write it myself</button>}
                {m.status === "new" && <button onClick={() => onSave({ status: "no_reply" })} className={`${btn} text-gray-500`}>No action needed</button>}
              </div>
            </>
          )}
          {m.status === "draft_requested" && (
            <>
              {noteBox("Thank her; we'll redo page 12 on Monday")}
              <div className="flex flex-wrap gap-2">
                <button onClick={() => onSave({ request_note: note.trim() || null })} className={`${btn} bg-purple-700 text-white`}>Update the note</button>
                <button onClick={() => onSave({ status: "draft_ready", reply_draft: m.reply_draft ?? "" })} className={`${btn} border border-gray-300 bg-white text-gray-700`}>Write it myself</button>
                <button onClick={() => onSave({ status: "no_reply" })} className={`${btn} text-gray-500`}>No action needed</button>
              </div>
              <p className="text-[11px] text-purple-800">Claude drafts this at the next Red Comet session; the draft then waits here for you.</p>
            </>
          )}
          {(m.status === "draft_ready" || m.status === "approved") && (
            <>
              <label className="block text-xs font-semibold text-gray-600">
                {m.status === "approved" ? "Approved — Claude posts this in Buzz at the next session" : m.reply_draft ? "Claude's draft — change anything you like, then approve" : "Your reply — write it, then approve"}
                <textarea rows={6} value={draft} onChange={(e) => setDraft(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-2 py-1.5 text-sm font-normal text-gray-800" />
              </label>
              {m.action_type === "question" && m.status === "draft_ready" && (
                <p className="rounded-lg bg-violet-50 px-2 py-1.5 text-[11px] text-violet-900">📝 A question for the student: ask {m.students?.first_name ?? "the student"} and type their own answer where the [square brackets] are. Claude writes the sentence around it but never answers for the student.</p>
              )}
              {/\[[^\]]*\]/.test(draft) && <p className="text-[11px] font-semibold text-amber-700">Fill in the part in [square brackets] before you approve.</p>}
              <div className="flex flex-wrap gap-2">
                {m.status === "draft_ready" && <button onClick={() => onSave({ status: "approved", reply_draft: draft })} disabled={!draft.trim() || /\[[^\]]*\]/.test(draft)} className={`${btn} bg-navy text-white`}>Approve &amp; submit</button>}
                {m.status === "approved" && <button onClick={() => onSave({ status: "draft_ready", reply_draft: draft })} className={`${btn} border border-gray-300 bg-white text-gray-700`}>Undo approval</button>}
                {draft !== (m.reply_draft ?? "") && <button onClick={() => onSave({ reply_draft: draft })} className={`${btn} border border-gray-300 bg-white text-gray-700`}>Save changes</button>}
                {m.status === "draft_ready" && <button onClick={() => setRedo(!redo)} className={`${btn} border border-gray-300 bg-white text-gray-700`}>Ask Claude to redo</button>}
                {m.status === "draft_ready" && <button onClick={() => onSave({ status: "no_reply" })} className={`${btn} text-gray-500`}>No action needed</button>}
                <button onClick={() => { if (window.confirm("Mark as replied? Use this if you posted the reply in Buzz yourself.")) onSave({ status: "replied", reply_text: draft, replied_by: "marked by the office" }); }} className={`${btn} text-emerald-deep`}>I posted it myself</button>
              </div>
              {redo && (
                <div className="rounded-lg border border-purple-200 bg-purple-50 p-2">
                  {noteBox("Shorter, and say the page goes with Monday's check-in")}
                  <button onClick={() => onSave({ status: "draft_requested", request_note: note.trim() || "Please redo this draft." })} className={`${btn} mt-2 bg-purple-700 text-white`}>Send back to Claude</button>
                </div>
              )}
              {m.status === "draft_ready" && <p className="text-[11px] text-gray-500">Approve &amp; submit sends it to To post; Claude posts it in Buzz at the next session and it moves to Replied.</p>}
            </>
          )}
          {m.request_note && m.status !== "new" && m.status !== "no_reply" && !redo && <p className="text-[11px] text-gray-500">Note for Claude: {m.request_note}</p>}
        </div>
      )}

      {m.student_id && <History m={m} name={name} />}
    </div>
  );
}

// Earlier answered or ignored messages for the same student and subject: a carousel, collapsed by default.
function History({ m, name }: { m: Msg; name: string }) {
  const [items, setItems] = useState<Msg[] | null>(null);
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);
  useEffect(() => {
    supabase.from("redcomet_messages").select("id, subject, activity, from_name, body, title, sent_at, status, reply_text, replied_at, replied_by")
      .eq("student_id", m.student_id!).eq("subject", m.subject).in("status", ["replied", "no_reply"]).neq("id", m.id)
      .order("sent_at", { ascending: false }).limit(50)
      .then(({ data }) => setItems((data as unknown as Msg[]) ?? []));
  }, [m.id]);
  if (!items || !items.length) return <p className="mt-4 border-t border-gray-100 pt-3 text-xs text-gray-400">No earlier answered messages for {name.split(" ")[0]} in {m.subject}.</p>;
  const answered = items.filter((x) => x.status === "replied").length;
  const h = items[Math.min(i, items.length - 1)];
  return (
    <div className="mt-4 border-t border-gray-100 pt-3">
      <button onClick={() => setOpen(!open)} className="view-ok flex w-full items-center gap-2 text-left text-sm font-semibold text-navy">
        <span className="w-3 text-gray-400">{open ? "▾" : "▸"}</span>
        History — {name.split(" ")[0]} · {m.subject}
        <span className="text-xs font-normal text-gray-500">{answered} answered{items.length - answered ? `, ${items.length - answered} no reply` : ""}</span>
      </button>
      {open && (
        <div className="mt-2">
          <div className="rounded-xl border border-gray-200 bg-white p-3">
            <div className="flex items-center gap-2 text-[11px] text-gray-500">
              <span className={`rounded-full px-1.5 py-0.5 font-bold uppercase ${BADGE[h.status].cls}`}>{BADGE[h.status].label}</span>
              <span>{h.from_name ?? "Red Comet"} · {when(h.sent_at)}</span>
            </div>
            {h.activity && <div className="mt-1 text-xs text-gray-500">{h.activity}</div>}
            <div className="mt-1.5 whitespace-pre-wrap text-sm text-gray-800">{h.body}</div>
            {h.status === "replied" && (
              <div className="mt-2 rounded-lg bg-emerald-50 p-2 text-sm">
                <div className="text-[11px] font-bold uppercase text-emerald-deep">Our reply{h.replied_at ? ` · ${day(h.replied_at)}` : ""}</div>
                <div className="whitespace-pre-wrap text-gray-800">{h.reply_text}</div>
              </div>
            )}
          </div>
          <div className="view-ok mt-2 flex items-center justify-center gap-3">
            <button onClick={() => setI(Math.max(0, i - 1))} disabled={i === 0} aria-label="Newer" className="rounded-full border border-gray-300 px-2.5 py-0.5 text-sm disabled:opacity-30">‹</button>
            <div className="flex items-center gap-1">
              {items.length <= 12
                ? items.map((x, k) => <button key={x.id} onClick={() => setI(k)} aria-label={`Message ${k + 1}`} className={`h-2 w-2 rounded-full ${k === i ? "bg-navy" : "bg-gray-300"}`} />)
                : <span className="text-xs text-gray-500">{i + 1} of {items.length}</span>}
            </div>
            <button onClick={() => setI(Math.min(items.length - 1, i + 1))} disabled={i >= items.length - 1} aria-label="Older" className="rounded-full border border-gray-300 px-2.5 py-0.5 text-sm disabled:opacity-30">›</button>
          </div>
          <p className="mt-1 text-center text-[11px] text-gray-400">Newest first · {i + 1} of {items.length}</p>
        </div>
      )}
    </div>
  );
}
