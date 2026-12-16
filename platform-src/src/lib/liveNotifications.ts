// Live notifications (phase 46, President 2026-11-14): the bell updates the moment a notification
// is created, without a page refresh. Supabase Realtime on the notifications table (free plan,
// $0); the filter and RLS mean each person only ever receives their own rows.
import { useEffect, useRef } from "react";
import { chime } from "./sound";
import { supabase } from "./supabase";

export function useLiveNotifications<T extends { id: number }>(userId: string | undefined, onNew: (row: T) => void) {
  const cb = useRef(onNew);
  cb.current = onNew;
  useEffect(() => {
    if (!userId) return;
    const ch = supabase
      .channel(`notifications:${userId}`)
      .on("postgres_changes",
        { event: "INSERT", schema: "public", table: "notifications", filter: `recipient_id=eq.${userId}` },
        (p) => { chime(); cb.current(p.new as T); })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [userId]);
}

/** Prepend a new row to a list, skipping duplicates and keeping it at most `max` long. */
export function prependUnique<T extends { id: number }>(list: T[], row: T, max = 30): T[] {
  return list.some((x) => x.id === row.id) ? list : [row, ...list].slice(0, max);
}

// ---------------------------------------------------------------------------------------------
// Phase 61 (President 2026-12-16): "I click on it and then notification go away. Same thing for
// Admin." Opening a notification clears it: out of the bell for good, and its copy on the phone's
// lock screen closes too. The row stays (read, with dismissed_at) for the school's records.

const GONE_EVENT = "falah:notif-gone";
const gone = new Set<number>();   // cleared on this device: a list loading at the same moment may still have them

export async function dismissNotifications(ids: number[]) {
  ids = ids.filter((i) => Number.isFinite(i) && i > 0);
  if (!ids.length) return;
  ids.forEach((i) => gone.add(i));
  window.dispatchEvent(new CustomEvent<number[]>(GONE_EVENT, { detail: ids }));
  closeOnPhone(ids);
  await supabase.from("notifications").update({ is_read: true, dismissed_at: new Date().toISOString() }).in("id", ids);
}

/** Rows cleared on this device are treated as cleared even if the list was read before the update landed. */
export function withGone<T extends { id: number; is_read: boolean; dismissed_at?: string | null }>(rows: T[]): T[] {
  return rows.map((n) => (gone.has(n.id) && !n.dismissed_at ? { ...n, is_read: true, dismissed_at: new Date().toISOString() } : n));
}

/** A list hears about notifications cleared elsewhere on this device (the phone alert, the feed). */
export function useNotificationsGone(onGone: (ids: number[]) => void) {
  const cb = useRef(onGone);
  cb.current = onGone;
  useEffect(() => {
    const h = (e: Event) => cb.current((e as CustomEvent<number[]>).detail ?? []);
    window.addEventListener(GONE_EVENT, h);
    return () => window.removeEventListener(GONE_EVENT, h);
  }, []);
}

// the phone alert has tag "n<id>" (sw.js); close it once the notification is cleared in the app
function closeOnPhone(ids: number[]) {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.getRegistration().then((reg) => {
    if (!reg || !("getNotifications" in reg)) return;
    ids.forEach((id) => reg.getNotifications({ tag: "n" + id }).then((l) => l.forEach((x) => x.close())).catch(() => {}));
  }).catch(() => {});
}
