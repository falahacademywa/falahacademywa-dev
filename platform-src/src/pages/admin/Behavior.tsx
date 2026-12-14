// Admin → Students & Classes → Behavior (phase 54, President 2026-12-06; simplified design).
// Every behavior report from teachers and staff this school year. A teacher's report lands here first
// with the time it was sent. The report opens read-only (phase 60, 2026-12-13); Edit opens a pop-up where
// the Principal or the office (Behavior "edit") corrects the type, picks "What the school did" and writes
// the comment for the parents (required), then presses Send to parents there. The teacher's words and the
// time never change, and the parents never see the teacher's words: they read the comment only.
// After sending, Edit still changes the comment and the rest (no new alert); Delete hides it from everyone.
// "⚑ Report behavior" records one from the office with the same form, then opens it for the check.
// /admin/behavior?id=N opens report N (the link in the phone alert and e-mail).
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase, configMissing } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { KINDS, ACTIONS, kindLabel, kindIcon, ordinal, whenShort, timeShort, type BehaviorKind } from "../../lib/behavior";
import BehaviorForm, { type BehaviorChild } from "../../components/BehaviorForm";
import { RichEditor, RichView, toPlain } from "../../components/RichText";
import { useUrlFlag, useUrlState } from "../../lib/urlState";

interface Row {
  id: number; student_id: string; first_name: string; last_name: string; grade_name: string | null; kind: BehaviorKind;
  details: string; occurred_at: string; nth: number | null; policy_step: string | null; school_action: string | null;
  reporter_name: string | null; parents_linked: number; parents_told: number; parents_read: number; staff_told: number;
  approved_at: string | null; approver_name: string | null; created_at: string; updated_at: string;   // created_at = when it was sent
  parent_note: string | null;   // the admin's comment: the only words the parents read (phase 60)
}
interface Kid { student_id: string; first_name: string; last_name: string; grade_name: string | null; photo: string | null }

const monthKey = (iso: string) => iso.slice(0, 7);
const whenCell = (iso: string) => {
  const d = new Date(iso);
  const days = (Date.now() - d.getTime()) / 86400000;
  return days < 6 ? `${d.toLocaleDateString("en-US", { weekday: "short" })} ${timeShort(iso)}` : `${whenShort(iso)}, ${timeShort(iso)}`;
};
function Label({ children }: { children: React.ReactNode }) {
  return <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-gray-400">{children}</p>;
}
const sameDay = (a: string, b: string) => new Date(a).toDateString() === new Date(b).toDateString();

export default function Behavior() {
  const { can } = useAuth();
  const canEdit = can("behavior", "edit");
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  // 2026-12-12: filters live in the address (Back keeps them)
  const [q, setQ] = useUrlState("q");
  const [kindRaw, setKindF] = useUrlState("kind");
  const kindF = kindRaw as "" | BehaviorKind;
  const [monthF, setMonthF] = useUrlState("month");
  const [onlyWaiting, setOnlyWaiting] = useUrlFlag("waiting");
  const [sp, setSp] = useSearchParams();
  const openId = Number(sp.get("id")) || null;
  const [adding, setAdding] = useState(false);

  async function load() {
    if (configMissing) return;
    setLoading(true);
    const { data, error } = await supabase.rpc("behavior_list");
    setLoading(false);
    if (error) return setErr(error.message.includes("behavior_list") ? "Behavior is not set up on this project yet (phase 54)." : error.message);
    setRows((data as Row[]) ?? []);
  }
  useEffect(() => { load(); }, []);
  // after a check, a send or a delete: the menu's waiting count and the bell catch up (AdminLayout)
  const changed = async () => { await load(); window.dispatchEvent(new Event("falah:menu-counts")); };

  const waiting = rows.filter((r) => !r.approved_at).length;
  const months = useMemo(() => Array.from(new Set(rows.map((r) => monthKey(r.occurred_at)))).sort().reverse(), [rows]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((r) => (!onlyWaiting || !r.approved_at) && (!kindF || r.kind === kindF) && (!monthF || monthKey(r.occurred_at) === monthF)
      && (!t || `${r.first_name} ${r.last_name} ${toPlain(r.details)} ${toPlain(r.parent_note ?? "")} ${r.reporter_name ?? ""}`.toLowerCase().includes(t)))
      .sort((a, b) => Number(!!a.approved_at) - Number(!!b.approved_at));   // waiting first, then newest (the list comes newest first)
  }, [rows, q, kindF, monthF, onlyWaiting]);
  const open = rows.find((r) => r.id === openId) ?? null;
  const setOpen = (id: number | null) => { const n = new URLSearchParams(window.location.hash.split("?")[1] ?? ""); if (id) n.set("id", String(id)); else n.delete("id"); setSp(n, { replace: true }); };

  return (
    <div>
      <div className="mb-1 flex flex-wrap items-center gap-3">
        <h1 className="font-display text-2xl font-semibold text-navy">Behavior</h1>
        {waiting > 0 && (
          <button onClick={() => setOnlyWaiting(!onlyWaiting)}
            className={`view-ok rounded-full px-3 py-1 text-xs font-bold ${onlyWaiting ? "bg-amber-600 text-white" : "bg-amber-100 text-amber-800"}`}>
            {waiting} waiting for a check{onlyWaiting ? " ✕" : ""}
          </button>
        )}
        {canEdit && <button onClick={() => setAdding(true)} className="ml-auto rounded-lg bg-navy px-4 py-2 text-sm font-semibold text-white">⚑ Report behavior</button>}
      </div>
      <p className="mb-4 text-sm text-gray-500">Teachers' reports come here first, with the time they were sent. The parents are told only when you open a report, check it and press <b>Send to parents</b>. Counts start again every school year.</p>
      {err && <div className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{err}</div>}

      <section className="rounded-xl bg-white p-4 shadow-sm">
        <div className="view-ok mb-3 flex flex-wrap gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 Search a child, words, teacher…"
            className="w-64 rounded-lg border border-gray-300 px-3 py-1.5 text-sm" />
          <select value={kindF} onChange={(e) => setKindF(e.target.value as "" | BehaviorKind)} className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm">
            <option value="">All behaviors</option>
            {KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
          </select>
          <select value={monthF} onChange={(e) => setMonthF(e.target.value)} className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm">
            <option value="">All months</option>
            {months.map((m) => <option key={m} value={m}>{new Date(m + "-15").toLocaleDateString("en-US", { month: "long", year: "numeric" })}</option>)}
          </select>
          <span className="ml-auto self-center text-xs text-gray-400">{shown.length} of {rows.length}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 text-left text-[11px] uppercase tracking-wide text-gray-400">
                <th className="px-2 py-2">When</th><th className="px-2 py-2">Child</th><th className="px-2 py-2">Behavior</th>
                <th className="px-2 py-2">Time this year</th><th className="px-2 py-2">The school did</th><th className="px-2 py-2">Reported by</th><th className="px-2 py-2">Parents</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} onClick={() => setOpen(r.id)} className={`cursor-pointer border-b border-gray-100 hover:bg-silver/60 ${!r.approved_at ? "bg-amber-50" : ""}`}>
                  <td className="whitespace-nowrap px-2 py-2.5 text-gray-600">{whenCell(r.occurred_at)}</td>
                  <td className="px-2 py-2.5"><b className="text-navy">{r.first_name} {r.last_name}</b> <span className="text-xs text-gray-400">{r.grade_name}</span></td>
                  <td className="whitespace-nowrap px-2 py-2.5">{kindIcon(r.kind)} {kindLabel(r.kind)}</td>
                  <td className="px-2 py-2.5">{r.nth ? ordinal(r.nth) : "—"}</td>
                  <td className="px-2 py-2.5">{r.school_action ?? (r.approved_at ? <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-bold text-gray-500">To fill in</span> : <span className="text-gray-300">—</span>)}</td>
                  <td className="px-2 py-2.5 text-gray-600">{r.reporter_name}</td>
                  <td className="whitespace-nowrap px-2 py-2.5">
                    {!r.approved_at ? <span className="rounded-full bg-amber-500 px-2 py-0.5 text-xs font-bold text-white">Check &amp; send</span>
                      : r.parents_told === 0 ? <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-bold text-gray-500">no login</span>
                      : r.parents_read > 0 ? <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-bold text-green-700">read ✓</span>
                      : <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs font-bold text-blue-700">told</span>}
                  </td>
                </tr>
              ))}
              {!loading && !shown.length && (
                <tr><td colSpan={7} className="px-2 py-8 text-center text-sm text-gray-400">{rows.length ? "Nothing matches." : "No behavior reports yet."}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {open && <Drawer key={open.id} row={open} canEdit={canEdit} onClose={() => setOpen(null)} onChanged={changed} />}
      {adding && <AddDialog onClose={() => { setAdding(false); changed(); }} onSaved={async (id) => { setAdding(false); await changed(); setOpen(id); }} />}
    </div>
  );
}

// The report, read-only (President 2026-12-13: "show it in disabled form… option to edit… Send to Parents
// will only come in through popup"). Edit opens EditPopup; Delete stays here.
function Drawer({ row, canEdit, onClose, onChanged }: { row: Row; canEdit: boolean; onClose: () => void; onChanged: () => void }) {
  const waiting = !row.approved_at;
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);

  async function del() {
    setBusy(true);
    const { error } = await supabase.rpc("behavior_delete", { p_id: row.id });
    setBusy(false);
    if (error) return setMsg(error.message);
    onClose(); onChanged();
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
      <div className="h-full w-full max-w-lg overflow-y-auto bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center"><span className="text-sm text-gray-500">Behavior report</span>
          <button onClick={onClose} className="ml-auto text-2xl leading-none text-gray-400" aria-label="Close">×</button></div>
        <h2 className="mt-1 font-display text-xl font-semibold text-navy">{row.first_name} {row.last_name}</h2>
        <p className="text-xs text-gray-500">{row.grade_name} · sent by {row.reporter_name} on {whenShort(row.created_at)} at {timeShort(row.created_at)}</p>

        {waiting ? (
          <div className="mt-3 rounded-lg border-2 border-amber-400 bg-amber-50 p-3 text-sm text-amber-900">
            {canEdit
              ? <><b>Waiting for your check.</b> The parents have not been told. Press <b>Edit</b> to write the comment for the parents and send it.</>
              : <><b>Waiting for the Principal's check.</b> The parents have not been told yet.</>}
          </div>
        ) : (
          <div className="mt-3 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">
            <b>Sent to the parents</b> {sameDay(row.approved_at!, row.created_at) ? `at ${timeShort(row.approved_at!)}` : `on ${whenShort(row.approved_at!)} at ${timeShort(row.approved_at!)}`} by {row.approver_name ?? "—"}.
          </div>
        )}

        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">{kindIcon(row.kind)} {kindLabel(row.kind)}</span>
            {row.nth && <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-bold text-gray-600">{ordinal(row.nth)} this school year</span>}
          </div>
          <div><Label>When it happened</Label>
            <p className="text-sm text-gray-800">{whenShort(row.occurred_at)} at {timeShort(row.occurred_at)}</p></div>
          <div><Label>Teacher's words <span className="font-semibold normal-case tracking-normal">(only the school sees these)</span></Label>
            <RichView text={row.details} images={false} className="rounded-lg bg-silver px-3 py-2 text-sm" /></div>
          {row.policy_step && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><b>The policy says:</b> {row.policy_step}</div>
          )}
          <div><Label>What the school did</Label>
            <p className="text-sm text-gray-800">{row.school_action ?? <span className="text-gray-400">— not filled in yet —</span>}</p></div>
          <div><Label>Comment for the parents <span className="font-semibold normal-case tracking-normal">(the only words the parents read)</span></Label>
            {row.parent_note ? <RichView text={row.parent_note} images={false} className="rounded-lg border border-gray-200 px-3 py-2 text-sm" />
              : <p className="text-sm text-gray-400">— not written yet —</p>}</div>
          <div><Label>Told</Label>
            <p className="text-sm leading-relaxed text-gray-700">
              {timeShort(row.created_at)} · {row.staff_told ? `Principal and office staff (${row.staff_told}): phone alert and e-mail` : "Principal and office staff: nobody else (the person who reported it is the only one with Behavior)"}<br />
              {waiting
                ? <span className="font-semibold text-amber-800">Parents: not told yet{row.parents_linked ? ` (${row.parents_linked} parent login${row.parents_linked > 1 ? "s" : ""} will get it)` : " · no parent login is linked to this child"}</span>
                : <>Parents: {row.parents_told ? `${row.parents_told}, phone alert and e-mail${row.parents_read ? " · read ✓" : ""}` : "no parent login is linked"}</>}
            </p></div>
        </div>

        {msg && <div className={`mt-3 rounded-lg p-2 text-sm ${msg.includes("✓") ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"}`}>{msg}</div>}
        {canEdit && (
          <div className="mt-5 flex items-center gap-2">
            <button onClick={() => { setMsg(null); setEditing(true); }} className="rounded-lg bg-navy px-5 py-2 text-sm font-semibold text-white">Edit</button>
            {!confirmDel
              ? <button onClick={() => setConfirmDel(true)} className="ml-auto rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-red-700">Delete</button>
              : <span className="ml-auto flex items-center gap-2 text-sm"><span className="text-gray-600">Delete for everyone?</span>
                  <button onClick={del} disabled={busy} className="rounded-lg bg-red-600 px-3 py-2 font-semibold text-white">Delete</button>
                  <button onClick={() => setConfirmDel(false)} className="rounded-lg border border-gray-300 px-3 py-2 font-semibold text-gray-700">Keep</button></span>}
          </div>
        )}
        {canEdit && confirmDel && <p className="mt-2 text-xs text-gray-500">{waiting ? "The parents were never told; it is removed for everyone." : "The parents no longer see it."} Later reports of the same kind are counted again.</p>}
      </div>
      {editing && <EditPopup row={row} onClose={() => setEditing(false)} onDone={(m) => { setEditing(false); setMsg(m); onChanged(); }} />}
    </div>
  );
}

// Edit: the teacher's words and the time are locked; the type can be corrected; "What the school did" and
// the comment for the parents (required to send) are written here, and Send to parents lives only here.
function EditPopup({ row, onClose, onDone }: { row: Row; onClose: () => void; onDone: (msg: string) => void }) {
  const waiting = !row.approved_at;
  const preset = row.school_action && ACTIONS.includes(row.school_action) ? row.school_action : row.school_action ? "Something else" : "";
  const [action, setAction] = useState(preset);
  const [other, setOther] = useState(preset === "Something else" && row.school_action !== "Something else" ? row.school_action ?? "" : "");
  const [kind, setKind] = useState<BehaviorKind>(row.kind);
  const [note, setNote] = useState(row.parent_note ?? "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const actionText = action === "Something else" ? (other.trim() || "Something else") : action;
  const noteOk = !!toPlain(note);
  const dirty = kind !== row.kind || actionText !== (row.school_action ?? "") || note.trim() !== (row.parent_note ?? "");
  const args = () => ({ p_id: row.id, p_kind: kind !== row.kind ? kind : null, p_action: actionText, p_note: note.trim() });

  async function save() {
    if (!waiting && !noteOk) return setMsg("The parents already have this report, so the comment for the parents cannot be empty.");
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc("behavior_update", args());
    setBusy(false);
    if (error) return setMsg(error.message);
    onDone(waiting ? "Saved ✓ (not sent to the parents yet)" : "Saved ✓ The parents see the change; no new alert was sent.");
  }
  async function send() {
    if (!noteOk) return setMsg("Write a comment for the parents first.");
    setBusy(true); setMsg(null);
    const { data, error } = await supabase.rpc("behavior_approve", args());
    setBusy(false);
    if (error) return setMsg(error.message);
    const n = (data as { parents_told: number })?.parents_told ?? 0;
    onDone(n ? "Sent to the parents ✓" : "Checked ✓ (no parent login to send to)");
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/40 p-4" onClick={onClose}>
      <div className="my-6 w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center"><h3 className="font-display text-lg font-semibold text-navy">Edit · {row.first_name} {row.last_name}</h3>
          <button onClick={onClose} className="ml-auto text-2xl leading-none text-gray-400" aria-label="Close">×</button></div>

        <div className="mt-3 rounded-lg bg-gray-50 p-3 text-sm text-gray-600">
          <p className="text-[11px] font-bold uppercase tracking-wide text-gray-400">🔒 From the teacher · cannot be changed · parents don't see the words</p>
          <p className="mt-1">{whenShort(row.occurred_at)} at {timeShort(row.occurred_at)} · {row.reporter_name}</p>
          <RichView text={row.details} images={false} className="mt-1 text-gray-700" />
        </div>

        <div className="mt-4"><Label>Behavior</Label>
          <div className="grid grid-cols-4 gap-1.5">
            {KINDS.map((k) => (
              <button key={k.key} onClick={() => setKind(k.key)}
                className={`rounded-lg border-2 px-1 py-2 text-xs font-semibold text-navy ${kind === k.key ? "border-navy bg-[#eef2fb]" : "border-gray-200"}`}>
                <span className="block text-lg">{k.icon}</span>{k.label}</button>
            ))}
          </div>
          <p className="mt-1 text-xs text-gray-500">{kind === row.kind
            ? (row.nth ? `${ordinal(row.nth)} ${kindLabel(row.kind).toLowerCase()} this school year${row.policy_step ? ` · the policy says: ${row.policy_step}` : ""}` : "Not counted")
            : "Changed: the count and the policy step are worked out again when you save."}</p>
        </div>

        <div className="mt-4"><Label>What the school did</Label>
          <select value={action} onChange={(e) => setAction(e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm">
            <option value="">— not filled in yet —</option>
            {ACTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
          {action === "Something else" && (
            <input value={other} onChange={(e) => setOther(e.target.value)} maxLength={300} placeholder="What the school did"
              className="mt-2 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          )}
        </div>

        <div className="mt-4"><Label>Comment for the parents <span className="text-red-600">*</span> <span className="font-semibold normal-case tracking-normal">(the only words the parents read)</span></Label>
          <RichEditor value={note} onChange={(v) => { setNote(v); setMsg(null); }} placeholder="What happened and what the school did, in words for the family" minHeight="5rem" />
        </div>

        {msg && <div className="mt-3 rounded-lg bg-red-50 p-2 text-sm text-red-700">{msg}</div>}
        {waiting ? (
          <div className="mt-5 space-y-2">
            <button onClick={send} disabled={busy || !noteOk} className="w-full rounded-xl bg-green-600 py-3 text-base font-semibold text-white disabled:opacity-40">
              {busy ? "Sending…" : row.parents_linked ? `Send to parents (${row.parents_linked})` : "Mark as checked (no parent login)"}
            </button>
            <p className="text-center text-[11px] text-gray-500">{!noteOk ? "Write the comment for the parents to send it."
              : row.parents_linked ? "They get a phone alert and an e-mail, signed by you as Principal, and see it in Progress → Behavior."
              : "No parent login is linked to this child, so the portal cannot tell the family. Tell them yourself; this only marks the report as checked."}</p>
            <div className="flex gap-2 pt-1">
              <button onClick={save} disabled={busy || !dirty} className="rounded-lg border border-navy px-4 py-2 text-sm font-semibold text-navy disabled:opacity-40">Save, don't send yet</button>
              <button onClick={onClose} className="ml-auto rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700">Cancel</button>
            </div>
          </div>
        ) : (
          <div className="mt-5">
            <div className="flex gap-2">
              <button onClick={save} disabled={busy || !dirty} className="rounded-lg bg-navy px-5 py-2 text-sm font-semibold text-white disabled:opacity-40">{busy ? "Saving…" : "Save"}</button>
              <button onClick={onClose} className="ml-auto rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700">Cancel</button>
            </div>
            <p className="mt-2 text-[11px] text-gray-500">Already sent: the parents see the change in the app; no new alert is sent.</p>
          </div>
        )}
      </div>
    </div>
  );
}

function AddDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (id: number) => void }) {
  const [kids, setKids] = useState<Kid[]>([]);
  const [pick, setPick] = useState("");
  useEffect(() => { supabase.rpc("behavior_children").then(({ data }) => setKids((data as Kid[]) ?? [])); }, []);
  const k = kids.find((x) => x.student_id === pick);
  const child: BehaviorChild | null = k ? { id: k.student_id, first_name: k.first_name, last_name: k.last_name, grade_name: k.grade_name, photo: k.photo } : null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4" onClick={onClose}>
      <div className="mt-10 w-full max-w-md rounded-2xl bg-silver p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center"><h2 className="font-display text-xl font-semibold text-navy">⚑ Report behavior</h2>
          <button onClick={onClose} className="ml-auto text-2xl leading-none text-gray-400" aria-label="Close">×</button></div>
        {!child ? (
          <select value={pick} onChange={(e) => setPick(e.target.value)} className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
            <option value="">Choose a child…</option>
            {kids.map((x) => <option key={x.student_id} value={x.student_id}>{x.first_name} {x.last_name} · {x.grade_name}</option>)}
          </select>
        ) : <>
          <BehaviorForm key={child.id} child={child} office onDone={onClose} onSaved={onSaved} />
          <button onClick={() => setPick("")} className="mt-2 w-full text-center text-xs font-semibold text-royal">Choose a different child</button>
        </>}
      </div>
    </div>
  );
}
