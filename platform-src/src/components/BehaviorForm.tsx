// Report behavior (phase 54, President 2026-12-06): one child, one of four buttons, a sentence, Send.
// Used by the teacher app (⚑ on Today) and by Admin → Behavior. Sending records the time and tells the
// Principal and the office at once; the parents are told only after the Principal or an admin checks it
// (Admin → Behavior → Send to parents). The database works out the count and the policy step, which
// come back for the "Sent" screen. From the office (office = true) the form saves and hands the new
// report to onSaved, which opens it for the check.
import { useState } from "react";
import { supabase } from "../lib/supabase";
import { KINDS, ordinal, timeShort, type BehaviorKind } from "../lib/behavior";
import SecureImg from "./SecureImg";
import { RichEditor, toPlain } from "./RichText";

export interface BehaviorChild { id: string; first_name: string; last_name: string; grade_name: string | null; photo?: string | null }
interface Result { id: number; kind: BehaviorKind; nth: number | null; policy_step: string | null; first_name: string; occurred_at: string; parents_linked: number; staff_told: number }

export default function BehaviorForm({ child, onDone, office = false, onSaved }: { child: BehaviorChild; onDone: () => void; office?: boolean; onSaved?: (id: number) => void }) {
  const [kind, setKind] = useState<BehaviorKind | null>(null);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<Result | null>(null);

  async function send() {
    if (!kind) return setErr("Choose what happened.");
    if (!toPlain(details)) return setErr("Write a few words about what happened.");
    if (toPlain(details).length > 2000 || details.length > 8000) return setErr("That is too long. A few sentences are enough.");
    setBusy(true); setErr(null);
    const { data, error } = await supabase.rpc("behavior_report", { p_student: child.id, p_kind: kind, p_details: details.trim() });
    setBusy(false);
    if (error) return setErr(error.message);
    if (office && onSaved) return onSaved((data as Result).id);
    setRes(data as Result);
  }

  const avatar = child.photo
    ? <SecureImg src={child.photo} alt="" className="h-10 w-10 rounded-full object-cover" />
    : <div className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-navy/10 text-sm font-bold text-navy">{child.first_name[0]}{child.last_name[0]}</div>;

  if (res) {
    const counted = res.nth != null;
    return (
      <div>
        <div className="my-4 text-center">
          <div className="inline-flex h-16 w-16 items-center justify-center rounded-full bg-green-100 text-3xl font-extrabold text-green-700">✓</div>
          <h2 className="mt-2 font-display text-2xl font-semibold text-navy">Sent to the Principal</h2>
          <p className="text-sm text-gray-500">Recorded at {timeShort(res.occurred_at)}. The Principal and the office have it now.</p>
          <p className="mt-1 text-sm font-semibold text-gray-700">The parents are told after the Principal checks it.</p>
        </div>
        <div className="mb-3 flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
          {avatar}
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold text-navy">{child.first_name} {child.last_name}</div>
            <div className="text-xs text-gray-500">{KINDS.find((k) => k.key === res.kind)?.icon} {KINDS.find((k) => k.key === res.kind)?.label}</div>
          </div>
          {counted && <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">{ordinal(res.nth!)} this year</span>}
        </div>
        {res.policy_step && (
          <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <b>The policy says:</b> {res.policy_step}
          </div>
        )}
        {!office && (
          <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">
            {res.kind !== "other"
              ? <><b>What you do now:</b> take {child.first_name} to the Principal or the office. Only the Principal can send a child home.</>
              : <><b>What you do now:</b> if it is serious or keeps happening, take {child.first_name} to the office. The Principal and the office have your report.</>}
          </div>
        )}
        <button onClick={onDone} className="mt-4 w-full rounded-xl bg-navy py-3 font-semibold text-white">Done</button>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-3 flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        {avatar}
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold text-navy">{child.first_name} {child.last_name}</div>
          <div className="text-xs text-gray-500">{child.grade_name}</div>
        </div>
      </div>
      <div className="mb-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-gray-400">What happened?</p>
        <div className="grid grid-cols-2 gap-2">
          {KINDS.map((k) => (
            <button key={k.key} type="button" onClick={() => { setKind(k.key); setErr(null); }}
              className={`rounded-xl border-2 px-2 py-3 text-center text-sm font-semibold leading-tight text-navy ${kind === k.key ? "border-navy bg-[#eef2fb] ring-2 ring-navy ring-inset" : "border-gray-200 bg-white"}`}>
              <span className="mb-1 block text-2xl">{k.icon}</span>{k.label}
              {k.sub && <span className="mt-0.5 block text-[11px] font-medium text-gray-500">{k.sub}</span>}
            </button>
          ))}
        </div>
      </div>
      <div className="mb-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-gray-400">In a few words <span className="font-semibold normal-case tracking-normal">(only the school sees these; the Principal writes what the parents read)</span></p>
        {/* phase 58: bold, italic, sizes and lists; no pictures (a photo could show another child) */}
        <RichEditor value={details} onChange={(v) => { setDetails(v); setErr(null); }} placeholder="What you saw and heard" minHeight="4.5rem" />
        <p className="mt-1 text-[11px] text-gray-500">The Principal checks it, then the parents read it. Facts only, no other child's name.</p>
      </div>
      {err && <div className="mb-3 rounded-lg bg-red-50 p-2 text-sm text-red-700">{err}</div>}
      <button onClick={send} disabled={busy} className={`w-full rounded-xl py-3 text-base font-semibold text-white disabled:opacity-50 ${office ? "bg-navy" : "bg-red-600"}`}>
        {busy ? (office ? "Saving…" : "Sending…") : office ? "Next: check and send to parents" : "Send"}
      </button>
      <p className="mt-1.5 text-center text-[11px] text-gray-500">
        {office ? "The time is recorded now and cannot be changed later. Nothing goes to the parents until you press Send to parents on the next screen."
          : "Goes to the Principal now, with the time you press Send (parents see this time; it cannot be changed). Parents are told after the Principal checks it."}
      </p>
    </div>
  );
}
