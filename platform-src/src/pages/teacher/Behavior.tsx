// Teacher app — Report behavior (phase 54, President 2026-12-06). Opened from the ⚑ next to a child
// on Today; no extra tab. The child comes from the teacher's own roster.
import { useNavigate, useParams } from "react-router-dom";
import { useRoster } from "../../lib/teacher";
import BehaviorForm from "../../components/BehaviorForm";

export default function TeacherBehavior() {
  const { id } = useParams();
  const nav = useNavigate();
  const { roster, loading } = useRoster();
  const r = roster.find((x) => x.student_id === id);
  return (
    <div>
      <button onClick={() => nav("/teacher")} className="mb-1 text-sm text-gray-500">← Back</button>
      <h1 className="mb-3 font-display text-xl font-semibold text-navy">⚑ Report behavior</h1>
      {loading ? <p className="text-sm text-gray-400">Loading…</p>
        : !r ? <p className="rounded-xl border border-dashed border-gray-300 bg-white p-6 text-center text-sm text-gray-400">This child is not in your class.</p>
        : <BehaviorForm child={{ id: r.student_id, first_name: r.first_name, last_name: r.last_name, grade_name: r.grade_name, photo: r.profile_photo_url }}
            onDone={() => nav("/teacher")} />}
    </div>
  );
}
