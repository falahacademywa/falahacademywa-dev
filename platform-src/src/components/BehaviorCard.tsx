// Parent Progress tab → Behavior (phase 54, President 2026-12-06). The child's behavior notices this
// school year (only the ones the Principal has checked and sent; the database hides the rest): a count
// for bad words, hitting and scaring, then each notice with the date and time (when the teacher sent it),
// the school's comment for the parents (phase 60: never the teacher's own words, which parents cannot read)
// and what the school did (or, until the office fills that in, what the policy says). The phone alert and
// e-mail link here (/parent/progress?b=<id>), and that notice is highlighted.
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase, configMissing } from "../lib/supabase";
import { KINDS, kindLabel, ordinal, whenShort, timeShort } from "../lib/behavior";
import { RichView } from "./RichText";

interface Rep { id: number; kind: string; parent_note: string | null; occurred_at: string; nth: number | null; policy_step: string | null; school_action: string | null; school_year_id: number | null; created_at: string; approved_at: string | null }

export default function BehaviorCard({ studentId, firstName, yearId }: { studentId: string; firstName: string; yearId?: number }) {
  const [reps, setReps] = useState<Rep[] | null>(null);
  const [sp] = useSearchParams();
  const focus = Number(sp.get("b")) || null;

  useEffect(() => {
    if (configMissing) return;
    setReps(null);
    supabase.from("behavior_reports").select("id, kind, parent_note, occurred_at, nth, policy_step, school_action, school_year_id, created_at, approved_at")
      .eq("student_id", studentId).is("deleted_at", null).order("occurred_at", { ascending: false })
      .then(({ data }) => setReps((data as Rep[]) ?? []));
  }, [studentId]);

  // this school year (counts start again every year): the child's enrollment, else the newest year with a report
  const year = useMemo(() => yearId ?? (reps ?? []).reduce<number | null>((m, r) => (r.school_year_id != null && (m == null || r.school_year_id > m) ? r.school_year_id : m), null), [reps, yearId]);
  const list = useMemo(() => (reps ?? []).filter((r) => r.school_year_id === year), [reps, year]);
  useEffect(() => {
    if (focus && list.some((r) => r.id === focus)) window.setTimeout(() => document.getElementById(`beh-${focus}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 150);
  }, [focus, list]);

  if (reps === null) return null;
  const count = (k: string) => list.filter((r) => r.kind === k).length;
  const isNew = (r: Rep) => Date.now() - new Date(r.approved_at ?? r.created_at).getTime() < 2 * 86400000;

  return (
    <section className="rounded-xl bg-white p-5 shadow-sm">
      <div className="flex items-center gap-2">
        <h2 className="font-display text-lg font-semibold text-navy">Behavior — {firstName}</h2>
        <span className="ml-auto text-xs text-gray-400">this school year</span>
      </div>
      {!list.length ? (
        <p className="mt-2 text-sm text-gray-500">No behavior notices this school year. 🌟</p>
      ) : (
        <>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {KINDS.filter((k) => k.key !== "other").map((k) => (
              <span key={k.key} className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${count(k.key) ? "bg-amber-100 text-amber-800" : "bg-gray-100 text-gray-500"}`}>
                {k.icon} {k.label} {count(k.key)}
              </span>
            ))}
          </div>
          <div className="mt-2 divide-y divide-gray-100">
            {list.map((r) => (
              <div key={r.id} id={`beh-${r.id}`} className={`py-2.5 ${r.id === focus ? "-mx-2 rounded-lg bg-amber-50 px-2" : ""}`}>
                <div className="flex items-center gap-2">
                  <b className="text-sm text-navy">{whenShort(r.occurred_at)} at {timeShort(r.occurred_at)} · {kindLabel(r.kind)}{r.nth ? ` · ${ordinal(r.nth)}` : ""}</b>
                  {isNew(r) && <span className="ml-auto rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-700">New</span>}
                </div>
                {r.parent_note && <RichView text={r.parent_note} images={false} className="mt-1 text-sm text-gray-700" />}
                {r.school_action
                  ? <p className="mt-1 text-sm text-gray-500"><b className="text-gray-700">The school:</b> {r.school_action}</p>
                  : r.policy_step && <p className="mt-1 text-sm text-gray-500"><b className="text-gray-700">The policy says:</b> {r.policy_step}</p>}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
