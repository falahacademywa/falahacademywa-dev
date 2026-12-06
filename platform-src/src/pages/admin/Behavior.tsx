// Admin → Students & Classes → Behavior (phase 54, President 2026-12-06; simplified design).
// Every behavior report from teachers and staff this school year, newest first, with search and
// filters. A click opens the report: what happened, the count and what the policy says, "What the
// school did" (parents see it), who was told, Edit and Delete. "⚑ Report behavior" records one
// from the office with the same form as the teacher app. /admin/behavior?id=N opens report N
// (the link in the phone alert and e-mail).
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase, configMissing } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { KINDS, ACTIONS, kindLabel, kindIcon, ordinal, whenShort, timeShort, type BehaviorKind } from "../../lib/behavior";
import BehaviorForm, { type BehaviorChild } from "../../components/BehaviorForm";

interface Row {
  id: number; student_id: string; first_name: string; last_name: string; grade_name: string | null; kind: BehaviorKind;
  details: string; occurred_at: string; nth: number | null; policy_step: string | null; school_action: string | null;
  reporter_name: string | null; parents_told: number; parents_read: number; staff_told: number; updated_at: string;
}
interface Kid { student_id: string; first_name: string; last_name: string; grade_name: string | null; photo: string | null }

const monthKey = (iso: string) => iso.slice(0, 7);
const whenCell = (iso: string) => {
  const d = new Date(iso), now = new Date();
  const days = (now.getTime() - d.getTime()) / 86400000;
  return days < 6 ? `${d.toLocaleDateString("en-US", { weekday: "short" })} ${timeShort(iso)}` : whenShort(iso);
};

export default function Behavior() {
  const { can } = useAuth();
  const canEdit = can("behavior", "edit");
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [kindF, setKindF] = useState<"" | BehaviorKind>("");
  const [monthF, setMonthF] = useState("");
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

  const months = useMemo(() => Array.from(new Set(rows.map((r) => monthKey(r.occurred_at)))).sort().reverse(), [rows]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return rows.filter((r) => (!kindF || r.kind === kindF) && (!monthF || monthKey(r.occurred_at) === monthF)
      && (!t || `${r.first_name} ${r.last_name} ${r.details} ${r.reporter_name ?? ""}`.toLowerCase().includes(t)));
  }, [rows, q, kindF, monthF]);
  const open = rows.find((r) => r.id === openId) ?? null;
  const setOpen = (id: number | null) => { const n = new URLSearchParams(sp); if (id) n.set("id", String(id)); else n.delete("id"); setSp(n, { replace: true }); };
  const toFill = rows.filter((r) => !r.school_action).length;

  return (
    <div>
      <div className="mb-1 flex flex-wrap items-center gap-3">
        <h1 className="font-display text-2xl font-semibold text-navy">Behavior</h1>
        {toFill > 0 && <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">{toFill} to fill in</span>}
        {canEdit && <button onClick={() => setAdding(true)} className="ml-auto rounded-lg bg-navy px-4 py-2 text-sm font-semibold text-white">⚑ Report behavior</button>}
      </div>
      <p className="mb-4 text-sm text-gray-500">Every report from teachers and staff. Parents and the office are told the moment a report is sent. Counts start again every school year.</p>
      {err && <div className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{err}</div>}

      <section className="rounded-xl bg-white p-4 shadow-sm">
        <div className="mb-3 flex flex-wrap gap-2">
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
                <tr key={r.id} onClick={() => setOpen(r.id)} className={`cursor-pointer border-b border-gray-100 hover:bg-silver/60 ${!r.school_action ? "bg-amber-50/60" : ""}`}>
                  <td className="whitespace-nowrap px-2 py-2.5 text-gray-600">{whenCell(r.occurred_at)}</td>
                  <td className="px-2 py-2.5"><b className="text-navy">{r.first_name} {r.last_name}</b> <span className="text-xs text-gray-400">{r.grade_name}</span></td>
                  <td className="whitespace-nowrap px-2 py-2.5">{kindIcon(r.kind)} {kindLabel(r.kind)}</td>
                  <td className="px-2 py-2.5">{r.nth ? ordinal(r.nth) : "—"}</td>
                  <td className="px-2 py-2.5">{r.school_action ?? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">To fill in</span>}</td>
                  <td className="px-2 py-2.5 text-gray-600">{r.reporter_name}</td>
                  <td className="px-2 py-2.5">
                    {r.parents_told === 0 ? <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-bold text-gray-500">no login</span>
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

      {open && <Drawer key={open.id} row={open} canEdit={canEdit} onClose={() => setOpen(null)} onChanged={load} />}
      {adding && <AddDialog onClose={() => { setAdding(false); load(); }} />}
    </div>
  );
}

function Drawer({ row, canEdit, onClose, onChanged }: { row: Row; canEdit: boolean; onClose: () => void; onChanged: () => void }) {
  const preset = row.school_action && ACTIONS.includes(row.school_action) ? row.school_action : row.school_action ? "Something else" : "";
  const [action, setAction] = useState(preset);
  const [other, setOther] = useState(preset === "Something else" && row.school_action !== "Something else" ? row.school_action ?? "" : "");
  const [editing, setEditing] = useState(false);
  const [kind, setKind] = useState<BehaviorKind>(row.kind);
  const [details, setDetails] = useState(row.details);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);

  const actionText = action === "Something else" ? (other.trim() || "Something else") : action;
  const dirty = actionText !== (row.school_action ?? "") || (editing && (kind !== row.kind || details.trim() !== row.details));

  async function save() {
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc("behavior_update", {
      p_id: row.id, p_kind: editing ? kind : null, p_details: editing ? details.trim() : null, p_action: actionText });
    setBusy(false);
    if (error) return setMsg(error.message);
    setEditing(false); setMsg("Saved ✓"); onChanged();
  }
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
        <p className="text-xs text-gray-500">{row.grade_name} · {whenShort(row.occurred_at)}, {timeShort(row.occurred_at)} · {row.reporter_name}</p>

        {!editing ? (
          <>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">{kindIcon(row.kind)} {kindLabel(row.kind)}</span>
              {row.nth && <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-bold text-gray-600">{ordinal(row.nth)} this school year</span>}
            </div>
            <div className="mt-2 whitespace-pre-wrap rounded-lg bg-silver px-3 py-2 text-sm">{row.details}</div>
          </>
        ) : (
          <div className="mt-3 space-y-2">
            <div className="grid grid-cols-4 gap-1.5">
              {KINDS.map((k) => (
                <button key={k.key} onClick={() => setKind(k.key)}
                  className={`rounded-lg border-2 px-1 py-2 text-xs font-semibold text-navy ${kind === k.key ? "border-navy bg-[#eef2fb]" : "border-gray-200"}`}>
                  <span className="block text-lg">{k.icon}</span>{k.label}</button>
              ))}
            </div>
            <textarea value={details} onChange={(e) => setDetails(e.target.value)} rows={3} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
            <p className="text-[11px] text-gray-500">Parents see the change in the app; no new alert is sent. The count is worked out again.</p>
          </div>
        )}

        {row.policy_step && !editing && (
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><b>The policy says:</b> {row.policy_step}</div>
        )}

        <div className="mt-4">
          <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-gray-400">What the school did <span className="font-semibold normal-case tracking-normal">(parents see this)</span></p>
          <select value={action} onChange={(e) => setAction(e.target.value)} disabled={!canEdit}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm disabled:bg-gray-50">
            <option value="">— not filled in yet —</option>
            {ACTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
          {action === "Something else" && (
            <input value={other} onChange={(e) => setOther(e.target.value)} disabled={!canEdit} maxLength={300} placeholder="What the school did"
              className="mt-2 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          )}
        </div>

        <div className="mt-4">
          <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-gray-400">Told</p>
          <p className="text-sm text-gray-700">
            {timeShort(row.occurred_at)} · {row.parents_told ? `Parents (${row.parents_told}): phone alert and e-mail${row.parents_read ? ` · read ✓` : ""}` : "No parent login is linked to this child"}<br />
            {timeShort(row.occurred_at)} · {row.staff_told ? `Principal and office staff (${row.staff_told}): phone alert and e-mail` : "Principal and office staff: nobody else (the person who reported it is the only one with Behavior)"}
          </p>
        </div>

        {msg && <div className={`mt-3 rounded-lg p-2 text-sm ${msg.endsWith("✓") ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"}`}>{msg}</div>}
        {canEdit && (
          <div className="mt-5 flex items-center gap-2">
            <button onClick={save} disabled={busy || !dirty} className="rounded-lg bg-navy px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">Save</button>
            {!editing
              ? <button onClick={() => setEditing(true)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700">Edit</button>
              : <button onClick={() => { setEditing(false); setKind(row.kind); setDetails(row.details); }} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700">Cancel edit</button>}
            {!confirmDel
              ? <button onClick={() => setConfirmDel(true)} className="ml-auto rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-red-700">Delete</button>
              : <span className="ml-auto flex items-center gap-2 text-sm"><span className="text-gray-600">Delete for everyone?</span>
                  <button onClick={del} disabled={busy} className="rounded-lg bg-red-600 px-3 py-2 font-semibold text-white">Delete</button>
                  <button onClick={() => setConfirmDel(false)} className="rounded-lg border border-gray-300 px-3 py-2 font-semibold text-gray-700">Keep</button></span>}
          </div>
        )}
        {canEdit && confirmDel && <p className="mt-2 text-xs text-gray-500">The parents no longer see it, and later reports of the same kind are counted again.</p>}
      </div>
    </div>
  );
}

function AddDialog({ onClose }: { onClose: () => void }) {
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
          <BehaviorForm key={child.id} child={child} office onDone={onClose} />
          <button onClick={() => setPick("")} className="mt-2 w-full text-center text-xs font-semibold text-royal">Choose a different child</button>
        </>}
      </div>
    </div>
  );
}
