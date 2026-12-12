// Filters that survive Back (President 2026-12-12: "When we filter students by grade, we hit
// back... we lose filter... we should be retaining state on go back button").
// A page keeps its filters, search and sort in its own address (#/admin/students?grade=KG), so
// opening a record and pressing Back, a reload, or a shared link shows the list as it was left.
// Each change replaces the current history entry (no extra Back steps). Several setters may run
// in the same click: each one reads the live address, so none overwrites another.
import { useCallback } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

function liveParams(): URLSearchParams {
  const h = window.location.hash;
  const q = h.indexOf("?");
  return new URLSearchParams(q >= 0 ? h.slice(q + 1) : "");
}

function useWrite() {
  const nav = useNavigate();
  const loc = useLocation();
  return useCallback((edit: (p: URLSearchParams) => void) => {
    const p = liveParams();
    edit(p);
    const qs = p.toString();
    nav({ pathname: loc.pathname, search: qs ? "?" + qs : "" }, { replace: true });
  }, [nav, loc.pathname]);
}

/** A text value kept in the address under `key`; the default is left out of the address. */
export function useUrlState(key: string, def = ""): [string, (v: string) => void] {
  const [sp] = useSearchParams();
  const write = useWrite();
  const value = sp.get(key) ?? def;
  const set = useCallback((v: string) => write((p) => { if (v === def || v == null) p.delete(key); else p.set(key, v); }), [write, key, def]);
  return [value, set];
}

/** A yes/no value kept in the address as key=1. */
export function useUrlFlag(key: string, def = false): [boolean, (v: boolean) => void] {
  const [raw, setRaw] = useUrlState(key, def ? "1" : "0");
  return [raw === "1", (v: boolean) => setRaw(v ? "1" : "0")];
}

/** A nullable value (null = no filter). */
export function useUrlNullable(key: string): [string | null, (v: string | null) => void] {
  const [raw, setRaw] = useUrlState(key, "");
  return [raw === "" ? null : raw, (v: string | null) => setRaw(v ?? "")];
}
