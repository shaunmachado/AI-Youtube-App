// Shared interface pieces. Every stage builds from these so the studio looks like one tool.
// Values from Claude, Higgsfield or the web are always rendered as text children, never as HTML.

import { html, useState, useEffect, useRef, createContext, useContext } from "../vendor/preact-htm.js";
import { caps } from "../lib/caps.js";
import { toast } from "../lib/store.js";
import { fmtCredits, renderMd, safeUrl, hostOf, uid } from "../lib/format.js";
import { claudeErrorCopy } from "../lib/claude.js";
import { higgsErrorCopy, isTerminal } from "../lib/higgs.js";

const PATHS = {
  plus: "M8 3v10M3 8h10",
  check: "M3 8.5l3.2 3.2L13 4.8",
  x: "M4 4l8 8M12 4l-8 8",
  gear: "M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6M10 3v3M6 10v3",
  up: "M8 12.5v-9M4.5 7L8 3.5 11.5 7",
  eye: "M1.8 8S4 3.8 8 3.8 14.2 8 14.2 8 12 12.2 8 12.2 1.8 8 1.8 8zM8 6.2a1.8 1.8 0 100 3.6 1.8 1.8 0 000-3.6z",
  chevron: "M4.5 6.5L8 10l3.5-3.5",
  stop: "M4.5 4.5h7v7h-7z",
  play: "M5 3.5l7 4.5-7 4.5z",
  copy: "M5.5 5.5h7v7h-7zM3.5 10.5v-7h7",
  down: "M8 2.5v8M4.5 7.5L8 11l3.5-3.5M3 13.5h10",
  refresh: "M13 8a5 5 0 11-1.5-3.5M13 3v2.5h-2.5",
  out: "M6.5 3.5h-3v9h9v-3M9 3.5h3.5V7M12.5 3.5L7.5 8.5",
  trash: "M3.5 4.5h9M6.5 4.5v-1.5h3v1.5M5 4.5l.5 8h5l.5-8",
  search: "M7 12A5 5 0 107 2a5 5 0 000 10zM10.6 10.6L14 14",
  speak: "M3 6.2v3.6h2.4L8.6 12V4L5.4 6.2zM10.8 5.6a3.4 3.4 0 010 4.8M12.4 4a5.6 5.6 0 010 8",
  back: "M9.5 3.5L5 8l4.5 4.5",
  bolt: "M9 1.5L3.5 9H8l-1 5.5L12.5 7H8z",
  edit: "M3 13l.6-2.8 7-7 2.2 2.2-7 7zM9.5 4.3l2.2 2.2",
  list: "M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01",
};
export const Icon = ({ name }) => html`<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${PATHS[name] || ""} /></svg>`;

export function Button({ kind = "", size = "", icon, busy, disabled, onClick, title, type = "button", children }) {
  return html`<button type=${type} class=${["btn", kind, size].filter(Boolean).join(" ")} disabled=${disabled || busy} onClick=${onClick} title=${title}>
    ${icon && html`<${Icon} name=${icon} />`}${children}
  </button>`;
}
export const IconButton = ({ icon, label, onClick, disabled }) =>
  html`<button type="button" class="iconbtn" aria-label=${label} title=${label} onClick=${onClick} disabled=${disabled}><${Icon} name=${icon} /></button>`;

// A Field hands its label to the first control inside it, so clicking the label focuses the
// control and screen readers announce it.
const FieldLabel = createContext(null);
export function Field({ label, hint, children }) {
  const slot = useRef(null);
  if (!slot.current) slot.current = { id: uid("f"), taken: false };
  return html`<div class="field">
    ${label && html`<label for=${slot.current.id}>${label}</label>`}
    <${FieldLabel.Provider} value=${slot.current}>${children}<//>
    ${hint && html`<div class="hint">${hint}</div>`}
  </div>`;
}
function useFieldId(own) {
  const slot = useContext(FieldLabel);
  const mine = useRef(null);
  if (mine.current === null) {
    if (!own && slot && !slot.taken) { slot.taken = true; mine.current = slot.id; } else mine.current = "";
  }
  useEffect(() => () => { if (mine.current && slot) slot.taken = false; }, []);
  return own || mine.current || undefined;
}

/** Keeps what is being typed locally and commits after a pause or on blur, so each keystroke
 *  does not rewrite the saved project. */
function useDraft(value, onCommit, delay = 500) {
  const [draft, setDraft] = useState(value ?? "");
  const timer = useRef(null);
  const latest = useRef(draft);
  const focused = useRef(false);
  useEffect(() => { if (!focused.current && value !== latest.current) { latest.current = value ?? ""; setDraft(value ?? ""); } }, [value]);
  const commit = () => { clearTimeout(timer.current); timer.current = null; if (latest.current !== (value ?? "")) onCommit(latest.current); };
  useEffect(() => () => { if (timer.current) commit(); }, []);
  return {
    value: draft,
    onInput: (event) => { latest.current = event.target.value; setDraft(event.target.value); clearTimeout(timer.current); timer.current = setTimeout(commit, delay); },
    onFocus: () => { focused.current = true; },
    onBlur: () => { focused.current = false; commit(); },
  };
}
export function TextInput({ value, onCommit, placeholder, type = "text", id, ...rest }) {
  const bind = useDraft(value, onCommit);
  const fieldId = useFieldId(id);
  return html`<input class="input" id=${fieldId} type=${type} placeholder=${placeholder} ...${bind} ...${rest} />`;
}
export function TextArea({ value, onCommit, placeholder, rows = 3, kind = "", id, ...rest }) {
  const bind = useDraft(value, onCommit, 700);
  const fieldId = useFieldId(id);
  return html`<textarea class=${"textarea " + kind} id=${fieldId} rows=${rows} placeholder=${placeholder} ...${bind} ...${rest}></textarea>`;
}
export function Select({ value, options, onChange, id, ...rest }) {
  const fieldId = useFieldId(id);
  return html`<select class="select" id=${fieldId} value=${value} onChange=${(e) => onChange(e.target.value)} ...${rest}>${options.map((o) => html`<option value=${o.value} selected=${o.value === value}>${o.label}</option>`)}</select>`;
}
export const Segmented = ({ value, options, onChange, label }) =>
  html`<div class="seg" role="group" aria-label=${label}>${options.map((o) => html`<button type="button" aria-pressed=${String(o.value === value)} onClick=${() => onChange(o.value)} title=${o.title}>${o.label}</button>`)}</div>`;
export const Check = ({ checked, onChange, children }) =>
  html`<label class="check"><input type="checkbox" checked=${!!checked} onChange=${(e) => onChange(e.target.checked)} /><span>${children}</span></label>`;

export function Card({ title, actions, flush, children }) {
  return html`<section class="card">
    ${(title || actions) && html`<header class="card-head"><h2>${title}</h2>${actions}</header>`}
    <div class=${"card-body" + (flush ? " tight" : "")}>${children}</div>
  </section>`;
}
export const Empty = ({ title, children, action }) => html`<div class="empty"><h3>${title}</h3><p>${children}</p>${action}</div>`;
export const Tag = ({ kind = "", children }) => html`<span class=${"tag " + kind}>${children}</span>`;
export const Lamp = ({ state = "" }) => html`<i class=${"lamp " + state} aria-hidden="true"></i>`;
export const Credits = ({ n, approx }) => html`<span class="credits">${approx ? "~" : ""}${fmtCredits(n)}<small>cr</small></span>`;
export const Stat = ({ k, v, s }) => html`<div class="stat"><div class="k">${k}</div><div class="v">${v}</div>${s && html`<div class="s">${s}</div>`}</div>`;
export const Prose = ({ text }) => html`<div class="prose">${renderMd(text)}</div>`;

/** Planned against cap, with the part already made in green. */
export function Meter({ made = 0, planned = 0, cap = 0 }) {
  const top = Math.max(cap, planned, made, 1);
  const over = cap > 0 && planned > cap;
  return html`<div class="meter" role="img" aria-label=${"Made " + fmtCredits(made) + ", planned " + fmtCredits(planned) + (cap ? ", budget " + fmtCredits(cap) : "") + " credits"}>
    <i style=${{ width: (Math.min(made, planned) / top) * 100 + "%" }}></i>
    <i class=${over ? "over" : "plan"} style=${{ width: (Math.max(0, planned - made) / top) * 100 + "%" }}></i>
  </div>`;
}

export function SourceLink({ url, title }) {
  const safe = safeUrl(url);
  if (!safe) return html`<span class="faint">${title || url || "no link"}</span>`;
  return html`<a href=${safe} target="_blank" rel="noopener noreferrer" title=${safe}>${title || hostOf(safe)}</a>`;
}

/** The strip shown while a task from store.runTask is working. `preview` streams Claude's text. */
export function Thinking({ task, preview = false }) {
  const [, tick] = useState(0);
  useEffect(() => { if (!task.running) return undefined; const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, [task.running]);
  if (!task.running) return null;
  return html`<div class="stack" role="status">
    <div class="thinking">
      <i class="stripes"></i>
      <div class="grow"><b>${task.label || "Working"}</b>${task.note ? " · " + task.note : task.text ? " · writing" : " · thinking"}</div>
      <${Button} size="small" icon="stop" onClick=${task.stop}>Stop<//>
    </div>
    ${preview && task.text && html`<div class="card"><div class="card-body"><${Prose} text=${task.text} /></div></div>`}
  </div>`;
}

/** What went wrong, in the viewer's words, with a retry only when retrying can help. */
export function TaskError({ task, onRetry }) {
  const error = task.error;
  if (!error || task.running) return null;
  const copy = error.source === "higgsfield" ? higgsErrorCopy(error) : error.source === "claude" ? claudeErrorCopy(error) : { title: "Something went wrong on this page", body: error.message, canRetry: true };
  return html`<div class="note cut" role="alert">
    <div class="spread"><b>${copy.title}</b>
      <span class="row">${copy.canRetry && onRetry && html`<${Button} size="small" onClick=${() => { task.clearError(); onRetry(); }}>Try again<//>`}
      <${IconButton} icon="x" label="Dismiss" onClick=${task.clearError} /></span></div>
    <div>${copy.body}</div>
  </div>`;
}

export async function copyText(text, label = "Copied") {
  try { await navigator.clipboard.writeText(text); toast(label); return true; } catch { /* fall through to the selection method */ }
  try {
    const area = document.createElement("textarea");
    area.value = text; area.setAttribute("readonly", ""); area.style.position = "fixed"; area.style.opacity = "0";
    document.body.appendChild(area); area.select();
    const ok = document.execCommand("copy");
    area.remove();
    toast(ok ? label : "Copy was blocked. Select the text and copy it by hand.", ok ? "go" : "hold");
    return ok;
  } catch { toast("Copy was blocked. Select the text and copy it by hand.", "hold"); return false; }
}
export const CopyButton = ({ text, label = "Copy", size = "small" }) =>
  html`<${Button} size=${size} icon="copy" onClick=${() => copyText(typeof text === "function" ? text() : text)}>${label}<//>`;

/** Saves a text file through the viewer's download prompt. Hidden where downloads are not offered. */
export function DownloadButton({ filename, data, label = "Download", size = "small" }) {
  if (!caps.downloads) return null;
  const save = async () => {
    try { await caps.downloads.save({ filename, data: typeof data === "function" ? data() : data }); }
    catch (error) { if (!error || error.code !== "cancelled") toast("The file was not saved. You can copy the text instead.", "hold"); }
  };
  return html`<${Button} size=${size} icon="down" onClick=${save}>${label}<//>`;
}

/** Reads text aloud in a Claude voice. Hidden where speech is not offered. */
export function SpeakButton({ text, voice, label = "Read aloud" }) {
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => () => { if (speaking && caps.tts) try { caps.tts.stop(); } catch { /* nothing to stop */ } }, [speaking]);
  if (!caps.tts) return null;
  const toggle = async () => {
    if (speaking) { try { caps.tts.stop(); } catch { /* already idle */ } setSpeaking(false); return; }
    const source = String(typeof text === "function" ? text() : text || "").trim();
    if (!source) { toast("There is nothing to read yet.", "hold"); return; }
    // One paragraph per line, each under the 2,000 character limit.
    const lines = source.split(/\n\s*\n/).flatMap((p) => p.match(/[\s\S]{1,1800}(?:\s|$)/g) || [p]).map((p) => ({ text: p.trim(), ...(voice ? { voice } : {}) })).filter((l) => l.text);
    setSpeaking(true);
    try { await caps.tts.speak(lines); }
    catch (error) { if (error && error.code === "not_granted") toast("Read aloud is switched off for this page.", "hold"); else if (error && error.code === "rate_limited") toast("Read aloud is busy. Try again in a moment.", "hold"); }
    finally { setSpeaking(false); }
  };
  return html`<${Button} size="small" icon=${speaking ? "stop" : "speak"} onClick=${toggle}>${speaking ? "Stop reading" : label}<//>`;
}

const ASSET_WORDS = { pending: "Generating", queued: "In queue", in_progress: "Generating", processing: "Generating", completed: "Ready", failed: "Failed", nsfw: "Blocked by moderation", ip_detected: "Blocked: looks like protected IP", canceled: "Cancelled", cancelled: "Cancelled" };
/** Status of one generated asset with a link to the file. The page cannot load remote images
 *  itself, so finished media opens in a new tab or in the Higgsfield gallery below. */
export function AssetLine({ asset, what = "file" }) {
  if (!asset || (!asset.jobId && !asset.status)) return html`<span class="faint">Not made yet</span>`;
  const status = String(asset.status || "pending");
  const state = status === "completed" ? "go" : isTerminal(status) ? "cut" : "live";
  const link = safeUrl(asset.url);
  return html`<span class="row" style=${{ gap: "8px" }}>
    <${Lamp} state=${state} /><span>${ASSET_WORDS[status] || status}</span>
    ${link && html`<a href=${link} target="_blank" rel="noopener noreferrer">Open ${what}</a>`}
    ${asset.error && html`<span class="faint">${asset.error}</span>`}
  </span>`;
}

/** Higgsfield's own gallery for a set of finished jobs, shown inside the page where the viewer
 *  allows embeds. Where embeds do not run, the links in AssetLine are the way to look. */
export function Gallery({ jobs, height = 460 }) {
  const host = useRef(null);
  const handle = useRef(null);
  const [status, setStatus] = useState("idle");
  const key = jobs.map((job) => job.job_id).join(",");
  useEffect(() => {
    let gone = false;
    const call = { server: "Higgsfield", tool: "show_generation_by_ids", input: { jobs: jobs.slice(0, 60).map((job, index) => ({ index, job_id: job.job_id })) } };
    (async () => {
      const embed = caps.embed;
      if (!embed || typeof embed.render !== "function" || !host.current || !jobs.length) { setStatus("fallback"); return; }
      try {
        if (handle.current) { await handle.current.update(call); return; }
        const rendered = await embed.render(host.current, call);
        if (gone) { rendered.remove(); return; }
        handle.current = rendered;
        setStatus(rendered.status || "live");
        rendered.onStatus && rendered.onStatus((s) => setStatus((s && s.status) || "live"));
      } catch { setStatus("fallback"); }
    })();
    return () => { gone = true; };
  }, [key]);
  useEffect(() => () => { try { handle.current && handle.current.remove(); } catch { /* already gone */ } }, []);
  if (!jobs.length) return null;
  const closed = status === "fallback" || status === "blocked";
  // The host element has no Preact children: the embed owns whatever is inside it.
  return html`<div class="stack">
    <div ref=${host} style=${{ height: closed ? "0" : height + "px", overflow: "hidden" }}></div>
    ${closed && html`<p class="faint">The Higgsfield gallery cannot be shown inside this page here. Use the Open links beside each item, or look in your Higgsfield library.</p>`}
  </div>`;
}
