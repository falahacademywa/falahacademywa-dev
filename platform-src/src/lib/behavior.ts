// Behavior reports (phase 54, President 2026-12-06): shared labels for the teacher app, the
// parent Progress tab and Admin → Behavior. The counting and the policy step live in the database.
export type BehaviorKind = "bad_words" | "hitting" | "scaring" | "other";

export const KINDS: { key: BehaviorKind; label: string; icon: string; sub?: string }[] = [
  { key: "bad_words", label: "Bad words", icon: "🗣️" },
  { key: "hitting", label: "Hitting", icon: "✋", sub: "pushing, biting, kicking" },
  { key: "scaring", label: "Scaring others", icon: "😨", sub: "with words" },
  { key: "other", label: "Something else", icon: "📋" },
];
export const kindLabel = (k: string) => KINDS.find((x) => x.key === k)?.label ?? k;
export const kindIcon = (k: string) => KINDS.find((x) => x.key === k)?.icon ?? "⚑";

// What the office can choose under "What the school did" (parents see it)
export const ACTIONS = ["Talked with the child", "A warning", "Time-out", "Parent called", "Parent called, sent home", "Suspended", "Something else"];

export const ordinal = (n: number) => {
  const t = n % 100, d = n % 10;
  return n + (t >= 11 && t <= 13 ? "th" : d === 1 ? "st" : d === 2 ? "nd" : d === 3 ? "rd" : "th");
};

export const whenShort = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
export const timeShort = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
