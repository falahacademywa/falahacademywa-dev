// Formatted text (phase 58, President 2026-12-12): "Can we make teacher's feedback textbox as format
// enabled... so teachers can bold, italic, increase font size etc.... If they copy paste... retain the
// format... allow to paste image in this text box." Used for class updates and behavior reports.
//
// Stored as a SMALL, cleaned set of HTML: p, br, strong, em, u, s, ul, ol, li, a (http/https),
// span.rt-sm / rt-lg / rt-xl (text size) and, where pictures are allowed, img with a class-updates
// storage link. Everything else (fonts, colours, scripts, styles, other links and pictures) is
// dropped on paste and again on save, and the viewer re-cleans before showing, so a stored text can
// never run code. Older posts are plain text and show as before, with **stars** shown as bold.
// Alerts and e-mails use the words only (public.plain_text in the database; toPlain() here).
import { useEffect, useRef, useState, type ReactNode } from "react";
import SecureImg, { SecureLink } from "./SecureImg";
import { isPrivatePhoto, signedUrl } from "../lib/secureUrl";

const HTMLISH = /<(p|br|div|strong|b|em|i|u|s|ul|ol|li|span|img|a|font|h[1-6])\b[^>]*>/i;
export const isHtml = (s: string | null | undefined) => !!s && HTMLISH.test(s);
const SIZES = ["rt-sm", "rt-lg", "rt-xl"] as const;
const okImg = (src: string | null) => !!src && isPrivatePhoto(src) && src.includes("/class-updates/");

function esc(s: string) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }

/** Plain text (older posts, pasted plain text) as formatted HTML: lines kept, **bold** made bold. */
export function plainToHtml(t: string) {
  return t.split(/\r?\n/).map((line) => {
    const html = esc(line).replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    return `<p>${html || "<br>"}</p>`;
  }).join("");
}

function sizeOf(el: HTMLElement): string | null {
  if (el.tagName === "FONT") {
    const n = Number(el.getAttribute("size") ?? 3);
    return n <= 2 ? "rt-sm" : n === 3 ? null : n <= 5 ? "rt-lg" : "rt-xl";
  }
  const cls = SIZES.find((c) => el.classList.contains(c));
  if (cls) return cls;
  const fs = el.style?.fontSize;
  if (!fs) return null;
  const m = fs.match(/([\d.]+)\s*(pt|px|em|rem)?/);
  if (!m) return /small/.test(fs) ? "rt-sm" : /large/.test(fs) ? (/x+-large/.test(fs) ? "rt-xl" : "rt-lg") : null;
  let px = Number(m[1]);
  if (m[2] === "pt") px *= 4 / 3; else if (m[2] === "em" || m[2] === "rem") px *= 16;
  return px <= 13 ? "rt-sm" : px < 17 ? null : px < 22 ? "rt-lg" : "rt-xl";
}

/** Keep only the allowed formatting. `images`: keep class-updates pictures (editor pictures carry data-src). */
export function cleanHtml(input: string, { images = false } = {}): string {
  const src = new DOMParser().parseFromString(`<body>${input}</body>`, "text/html").body;
  const out = document.implementation.createHTMLDocument("");
  const root = out.createElement("div");

  const walk = (node: Node, into: HTMLElement) => {
    node.childNodes.forEach((ch) => {
      if (ch.nodeType === Node.TEXT_NODE) { into.appendChild(out.createTextNode(ch.textContent ?? "")); return; }
      if (ch.nodeType !== Node.ELEMENT_NODE) return;
      const el = ch as HTMLElement;
      const tag = el.tagName;
      if (/^(SCRIPT|STYLE|META|LINK|TITLE|HEAD|IFRAME|OBJECT|EMBED|SVG|MATH|TEMPLATE|NOSCRIPT|BUTTON|INPUT|SELECT|TEXTAREA|FORM)$/.test(tag)) return;
      if (tag === "BR") { into.appendChild(out.createElement("br")); return; }
      if (tag === "IMG") {
        const s = el.getAttribute("data-src") || el.getAttribute("src");
        if (images && okImg(s)) { const img = out.createElement("img"); img.setAttribute("src", s!); img.setAttribute("alt", ""); into.appendChild(img); }
        return;
      }
      let target = into;
      const wrap = (t: string) => { const w = out.createElement(t); target.appendChild(w); target = w; };
      const st = el.style;
      const weight = st?.fontWeight;
      const boldStyle = weight === "bold" || weight === "bolder" || Number(weight) >= 600;
      const plainB = tag === "B" && (weight === "normal" || Number(weight) > 0 && Number(weight) < 600);   // Google Docs wraps everything in <b style="font-weight:normal">
      if (/^(P|DIV|H[1-6]|BLOCKQUOTE|PRE|TR)$/.test(tag)) wrap("p");
      else if (tag === "UL" || tag === "OL") wrap(tag.toLowerCase());
      else if (tag === "LI") wrap("li");
      else if (tag === "A") {
        const href = el.getAttribute("href") ?? "";
        if (/^https?:\/\//i.test(href)) { wrap("a"); target.setAttribute("href", href); }
      }
      if (/^H[1-3]$/.test(tag)) { wrap("strong"); const s = out.createElement("span"); s.className = tag === "H1" ? "rt-xl" : "rt-lg"; target.appendChild(s); target = s; }
      else if (/^H[4-6]$/.test(tag)) wrap("strong");
      if (((tag === "B" || tag === "STRONG") && !plainB) || (boldStyle && tag !== "B" && tag !== "STRONG" && !/^H\d$/.test(tag))) wrap("strong");
      if (tag === "I" || tag === "EM" || st?.fontStyle === "italic") wrap("em");
      if (tag === "U" || /underline/.test(st?.textDecoration ?? "") || /underline/.test(st?.textDecorationLine ?? "")) wrap("u");
      if (tag === "S" || tag === "STRIKE" || tag === "DEL" || /line-through/.test(st?.textDecoration ?? "")) wrap("s");
      const size = sizeOf(el);
      if (size) { const s = out.createElement("span"); s.className = size; target.appendChild(s); target = s; }
      walk(el, target);
    });
  };
  walk(src, root);

  // tidy: no empty wrappers, no lists without items, no paragraphs inside paragraphs
  root.querySelectorAll("p p").forEach((p) => { p.replaceWith(...Array.from(p.childNodes)); });
  for (let pass = 0; pass < 3; pass++) {
    root.querySelectorAll("strong, em, u, s, span, a").forEach((e) => { if (!e.textContent && !e.querySelector("img, br")) e.remove(); });
    root.querySelectorAll("ul, ol").forEach((e) => { if (!e.querySelector("li")) e.remove(); });
  }
  // text sitting loose next to paragraphs gets its own paragraph
  const kids = Array.from(root.childNodes);
  if (kids.some((k) => k.nodeName === "P" || k.nodeName === "UL" || k.nodeName === "OL")) {
    let run: Node[] = [];
    const flush = (before: Node | null) => {
      if (run.some((n) => (n.textContent ?? "").trim() || n.nodeName === "IMG")) {
        const p = out.createElement("p"); run.forEach((n) => p.appendChild(n)); root.insertBefore(p, before);
      } else run.forEach((n) => n.parentNode?.removeChild(n));
      run = [];
    };
    for (const k of kids) {
      if (k.nodeName === "P" || k.nodeName === "UL" || k.nodeName === "OL") flush(k);
      else run.push(k);
    }
    flush(null);
  }
  const html = root.innerHTML.trim();
  return toPlain(html) || root.querySelector("img") ? html : "";
}

/** The words only (snippets, lengths, the assignment title made from a class update). */
export function toPlain(s: string | null | undefined): string {
  if (!s) return "";
  if (!isHtml(s)) return s.replace(/\*\*/g, "").trim();
  const body = new DOMParser().parseFromString(`<body>${s}</body>`, "text/html").body;
  body.querySelectorAll("br").forEach((b) => b.replaceWith("\n"));
  body.querySelectorAll("li").forEach((li) => li.prepend("• "));
  body.querySelectorAll("p, li, div").forEach((b) => b.append("\n"));
  return (body.textContent ?? "").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ---------------- view ----------------
function toReact(node: Node, key: string): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent;
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const el = node as HTMLElement;
  const kids = Array.from(el.childNodes).map((c, i) => toReact(c, key + "." + i));
  switch (el.tagName) {
    case "P": return <p key={key} className="min-h-[1em] [&:not(:last-child)]:mb-1.5">{kids}</p>;
    case "BR": return <br key={key} />;
    case "STRONG": return <strong key={key} className="font-semibold">{kids}</strong>;
    case "EM": return <em key={key}>{kids}</em>;
    case "U": return <u key={key}>{kids}</u>;
    case "S": return <s key={key}>{kids}</s>;
    case "UL": return <ul key={key} className="my-1 list-disc space-y-0.5 pl-5">{kids}</ul>;
    case "OL": return <ol key={key} className="my-1 list-decimal space-y-0.5 pl-5">{kids}</ol>;
    case "LI": return <li key={key}>{kids}</li>;
    case "A": return <a key={key} href={el.getAttribute("href") ?? undefined} target="_blank" rel="noreferrer noopener" className="text-royal underline">{kids}</a>;
    case "SPAN": {
      const c = el.className;
      return <span key={key} className={c === "rt-sm" ? "text-xs" : c === "rt-lg" ? "text-lg leading-snug" : c === "rt-xl" ? "text-xl leading-snug" : ""}>{kids}</span>;
    }
    case "IMG": {
      const s = el.getAttribute("src");
      return <SecureLink key={key} href={s} target="_blank" rel="noreferrer" className="my-1 inline-block"><SecureImg src={s} alt="Picture" loading="lazy" className="max-h-72 max-w-full rounded-lg border border-gray-200 object-contain" /></SecureLink>;
    }
    default: return <span key={key}>{kids}</span>;
  }
}

/** Shows a stored text: formatted (cleaned again) or, for older posts, plain with **bold**. */
export function RichView({ text, className = "", images = true }: { text: string | null | undefined; className?: string; images?: boolean }) {
  if (!text) return null;
  if (!isHtml(text)) {
    const parts = text.split(/(\*\*[^*\n]+\*\*)/g).filter(Boolean);
    return <p className={`whitespace-pre-wrap ${className}`}>{parts.map((p, i) => p.startsWith("**") && p.endsWith("**") && p.length > 4 ? <strong key={i} className="font-semibold">{p.slice(2, -2)}</strong> : <span key={i}>{p}</span>)}</p>;
  }
  const body = new DOMParser().parseFromString(`<body>${cleanHtml(text, { images })}</body>`, "text/html").body;
  return <div className={`break-words ${className}`}>{Array.from(body.childNodes).map((n, i) => toReact(n, String(i)))}</div>;
}

// ---------------- editor ----------------
const STEPS = [2, 3, 5, 6];   // <font size>: small, normal, large, huge

/**
 * A text box with a small toolbar. `value`/`onChange` carry the cleaned HTML ("" when empty).
 * `uploadImage` (class updates only) stores a pasted or dropped picture and returns its stored link.
 */
export function RichEditor({ value, onChange, placeholder, uploadImage, maxHtml = 8000, minHeight = "5.5rem", disabled }: {
  value: string; onChange: (html: string) => void; placeholder?: string;
  uploadImage?: (f: File) => Promise<string | null>; maxHtml?: number; minHeight?: string; disabled?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(null);
  const [note, setNote] = useState<string | null>(null);        // a paste or picture problem (stays until the next one)
  const [tooLong, setTooLong] = useState(false);
  const [busy, setBusy] = useState(false);
  const images = !!uploadImage;

  // show the value; while typing, the box is the source and is not rewritten
  useEffect(() => {
    const el = ref.current;
    if (!el || value === last.current) return;
    el.innerHTML = value ? (isHtml(value) ? cleanHtml(value, { images }) : plainToHtml(value)) : "";
    last.current = value;
    // pictures in the box need a signed link to show (the stored link stays in data-src)
    el.querySelectorAll("img").forEach(async (img) => {
      const s = img.getAttribute("src");
      if (s && isPrivatePhoto(s)) { img.setAttribute("data-src", s); const u = await signedUrl(s); if (u) img.setAttribute("src", u); }
    });
  }, [value, images]);

  function emit() {
    const el = ref.current;
    if (!el) return;
    const html = cleanHtml(el.innerHTML, { images });
    if (!html && el.innerHTML && !el.querySelector("img")) el.innerHTML = "";
    last.current = html;
    setTooLong(html.length > maxHtml);
    onChange(html);
  }
  function cmd(name: string, arg?: string) {
    if (disabled) return;
    ref.current?.focus();
    document.execCommand("styleWithCSS", false, "false");
    document.execCommand(name, false, arg);
    emit();
  }
  function size(dir: 1 | -1) {
    const cur = Number(document.queryCommandValue("fontSize")) || 3;
    const at = STEPS.findIndex((s) => s >= cur);
    const next = STEPS[Math.max(0, Math.min(STEPS.length - 1, (at < 0 ? 1 : at) + dir))];
    cmd("fontSize", String(next));
  }
  async function addPictures(files: File[]) {
    if (!uploadImage) { setNote("Pictures cannot be added to this text."); return; }
    setBusy(true); setNote(null);
    for (const f of files) {
      try {
        const stored = await uploadImage(f);
        if (!stored) continue;
        const shown = (await signedUrl(stored)) ?? stored;
        ref.current?.focus();
        document.execCommand("insertHTML", false, `<img src="${esc(shown)}" data-src="${esc(stored)}" alt="">`);
      } catch (e) { setNote(String((e as Error).message ?? e)); }
    }
    setBusy(false);
    emit();
  }
  function onPaste(e: React.ClipboardEvent<HTMLDivElement>) {
    const dt = e.clipboardData;
    const pics = Array.from(dt.files ?? []).filter((f) => f.type.startsWith("image/"));
    const html = dt.getData("text/html");
    const text = dt.getData("text/plain");
    if (pics.length && !(html && text.trim())) { e.preventDefault(); addPictures(pics); return; }
    e.preventDefault();
    setNote(null);
    if (html) {
      const clean = cleanHtml(html, { images });
      if (/<img\b/i.test(html) && !/<img\b/i.test(clean)) setNote("Pictures from that copy could not be pasted. Save the picture, then paste or drop the picture itself.");
      document.execCommand("insertHTML", false, clean || esc(text));
    } else if (text) {
      document.execCommand("insertHTML", false, plainToHtml(text));
    }
    emit();
  }
  function onDrop(e: React.DragEvent<HTMLDivElement>) {
    const pics = Array.from(e.dataTransfer.files ?? []).filter((f) => f.type.startsWith("image/"));
    if (!pics.length) return;
    e.preventDefault();
    addPictures(pics);
  }

  const b = "flex h-8 min-w-8 items-center justify-center rounded-md px-1.5 text-sm text-gray-700 hover:bg-silver active:bg-gray-200 disabled:opacity-40";
  const tool = (label: ReactNode, title: string, run: () => void) => (
    <button type="button" title={title} aria-label={title} disabled={disabled || busy} className={b}
      onMouseDown={(e) => { e.preventDefault(); run(); }}>{label}</button>
  );
  return (
    <div className={`mt-1 rounded-lg border bg-white ${note || tooLong ? "border-amber-400" : "border-gray-300"} focus-within:border-royal`}>
      <div className="flex flex-wrap items-center gap-0.5 border-b border-gray-200 px-1 py-0.5" role="toolbar" aria-label="Text formatting">
        {tool(<b>B</b>, "Bold", () => cmd("bold"))}
        {tool(<i className="font-serif">I</i>, "Italic", () => cmd("italic"))}
        {tool(<u>U</u>, "Underline", () => cmd("underline"))}
        <span className="mx-0.5 h-5 w-px bg-gray-200" />
        {tool(<span className="text-xs">A−</span>, "Smaller text", () => size(-1))}
        {tool(<span className="text-base font-semibold">A+</span>, "Bigger text", () => size(1))}
        <span className="mx-0.5 h-5 w-px bg-gray-200" />
        {tool("•≡", "Bulleted list", () => cmd("insertUnorderedList"))}
        {tool("1.≡", "Numbered list", () => cmd("insertOrderedList"))}
        {tool(<span className="text-xs">✕ format</span>, "Remove formatting from the selected text", () => cmd("removeFormat"))}
        {busy && <span className="ml-1 text-[11px] text-gray-500">Adding picture…</span>}
      </div>
      <div ref={ref} contentEditable={!disabled} suppressContentEditableWarning role="textbox" aria-multiline="true"
        data-placeholder={placeholder} onInput={emit} onBlur={emit} onPaste={onPaste} onDrop={onDrop}
        className="rt-editor max-h-[60vh] overflow-y-auto px-3 py-2 text-sm text-gray-800 outline-none [&_img]:my-1 [&_img]:max-h-48 [&_img]:rounded-md [&_li]:ml-5 [&_ol]:list-decimal [&_ul]:list-disc"
        style={{ minHeight }} />
      {(note || tooLong || images) && (
        <div className={`border-t border-gray-100 px-3 py-1 text-[11px] ${note || tooLong ? "text-amber-700" : "text-gray-400"}`}>
          {tooLong ? "This text is too long. Make it shorter or use less formatting." : note ?? "Tip: paste or drop a picture straight into the text."}
        </div>
      )}
    </div>
  );
}
