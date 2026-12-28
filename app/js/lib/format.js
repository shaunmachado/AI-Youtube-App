// Small pure helpers shared by every stage. No DOM, no state.
import { html } from "../vendor/preact-htm.js";

export const uid = (prefix = "") => prefix + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
export const sum = (list, pick = (x) => x) => list.reduce((total, item) => total + (Number(pick(item)) || 0), 0);

/** 1204.5 -> "1,204.5"; credits never show more than two decimals. */
export function fmtCredits(n) {
  const value = Number(n);
  if (!Number.isFinite(value)) return "–";
  return value.toLocaleString("en-US", { maximumFractionDigits: value < 10 ? 2 : 1 });
}

/** 495 -> "8:15" */
export function fmtClock(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}

export function timeAgo(ts) {
  if (!ts) return "";
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return mins + " min ago";
  const hours = Math.round(mins / 60);
  if (hours < 24) return hours + " h ago";
  return Math.round(hours / 24) + " d ago";
}

// ---- script text ----------------------------------------------------------
// A script is plain text. Lines starting with "## " are section headings and lines wrapped in
// [square brackets] are visual or stage notes. Neither is spoken, so neither counts as narration.

export const isHeading = (line) => /^#{1,3}\s+/.test(line.trim());
export const isNote = (line) => /^\[.*\]$/.test(line.trim());

/** The words a narrator would say: headings and [notes] removed. */
export function spokenText(script) {
  return String(script || "").split("\n").filter((line) => !isHeading(line) && !isNote(line)).join("\n")
    .replace(/\[[^\]\n]*\]/g, " ").trim();
}
export function wordCount(text) {
  const words = String(text || "").trim().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  return words ? words.length : 0;
}
export const speakSeconds = (script, wpm = 150) => (wordCount(spokenText(script)) / Math.max(60, wpm)) * 60;

/**
 * Splits a script into consecutive parts of roughly `target` spoken seconds, breaking at section
 * headings where it can and at blank lines where a section runs long. Long videos are planned
 * one part at a time so no single answer from Claude has to hold the whole shot list.
 */
export function scriptParts(script, wpm = 150, target = 110) {
  const limit = target * 1.45;
  const blocks = [];
  let current = [];
  const push = () => {
    const block = current.join("\n");
    current = [];
    if (!block.trim()) return;
    if (speakSeconds(block, wpm) <= limit) { blocks.push(block); return; }
    // One very long paragraph: cut it at sentence ends so it can still be planned in parts.
    let piece = [];
    for (const sentence of block.split(/(?<=[.!?])\s+/)) {
      if (piece.length && speakSeconds(piece.concat(sentence).join(" "), wpm) > target) { blocks.push(piece.join(" ")); piece = []; }
      piece.push(sentence);
    }
    if (piece.length) blocks.push(piece.join(" "));
  };
  for (const line of String(script || "").split("\n")) {
    if (isHeading(line)) { push(); current.push(line); }
    else if (!line.trim()) push();
    else current.push(line);
  }
  push();
  const parts = [];
  let text = [];
  let seconds = 0;
  const close = () => { if (text.length) parts.push({ text: text.join("\n\n"), seconds }); text = []; seconds = 0; };
  for (const block of blocks) {
    const length = speakSeconds(block, wpm);
    const startsSection = isHeading(block.split("\n")[0]);
    if (text.length && (seconds + length > limit || (startsSection && seconds >= target * 0.75))) close();
    text.push(block);
    seconds += length;
  }
  close();
  // A short tail is planned with the part before it instead of on its own.
  if (parts.length > 1 && parts[parts.length - 1].seconds < target * 0.35) {
    const tail = parts.pop();
    const last = parts[parts.length - 1];
    last.text += "\n\n" + tail.text;
    last.seconds += tail.seconds;
  }
  return parts;
}

/** Sections of a script with their spoken length, for chapters and timing. */
export function scriptSections(script, wpm = 150) {
  const sections = [];
  let current = { title: "Opening", lines: [] };
  for (const line of String(script || "").split("\n")) {
    if (isHeading(line)) {
      if (current.lines.join("").trim()) sections.push(current);
      current = { title: line.replace(/^#{1,3}\s+/, "").trim(), lines: [] };
    } else current.lines.push(line);
  }
  if (current.lines.join("").trim()) sections.push(current);
  let at = 0;
  return sections.map((section) => {
    const text = section.lines.join("\n").trim();
    const seconds = speakSeconds(text, wpm);
    const out = { title: section.title, text, words: wordCount(spokenText(text)), seconds, start: at };
    at += seconds;
    return out;
  });
}

// ---- Claude and connector output -----------------------------------------

/** Only https links are ever rendered as links. */
export function safeUrl(url) {
  const text = String(url || "").trim();
  return /^https:\/\/[^\s<>"']+$/i.test(text) ? text : "";
}
export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
}

/** Reads one JSON value out of a model reply: whole text, a fenced block, or first bracket to last. */
export function extractJSON(text) {
  const raw = String(text ?? "").trim();
  const attempts = [raw];
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) attempts.push(fence[1].trim());
  const first = raw.search(/[{[]/);
  const last = Math.max(raw.lastIndexOf("}"), raw.lastIndexOf("]"));
  if (first >= 0 && last > first) attempts.push(raw.slice(first, last + 1));
  for (const candidate of attempts) {
    try { return JSON.parse(candidate); } catch { /* try the next reading */ }
  }
  return undefined;
}

/**
 * Rescues a JSON answer that was cut off part-way: keeps everything up to the last complete item
 * of whatever list was being written and closes the brackets. Returns undefined when there is
 * nothing complete to keep. Used so a long answer that hits the length limit still delivers the
 * claims, shots or beats that did arrive.
 */
export function salvageJSON(text) {
  const raw = String(text ?? "");
  const start = raw.search(/[{[]/);
  if (start < 0) return undefined;
  const stack = [];
  let inString = false;
  let escaped = false;
  let cut = -1;
  let open = null;
  for (let i = start; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[") stack.push(ch);
    else if (ch === "}" || ch === "]") {
      stack.pop();
      if (!stack.length) { try { return JSON.parse(raw.slice(start, i + 1)); } catch { return undefined; } }
      if (stack[stack.length - 1] === "[") { cut = i + 1; open = stack.slice(); }
    }
  }
  if (cut < 0) return undefined;
  const closers = open.reverse().map((bracket) => (bracket === "{" ? "}" : "]")).join("");
  try { return JSON.parse(raw.slice(start, cut) + closers); } catch { return undefined; }
}

export const asArray = (value) => (Array.isArray(value) ? value : []);
export const asText = (value, max = 4000) => (value == null ? "" : String(value)).slice(0, max);
export const asNumber = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);

/** Renders the small Markdown subset Claude answers in. Everything is inserted as text nodes;
 *  links are kept only when they are https. Never uses innerHTML. */
export function renderMd(text) {
  const out = [];
  let list = null;
  const flush = () => { if (list) { out.push(list.ordered ? html`<ol>${list.items}</ol>` : html`<ul>${list.items}</ul>`); list = null; } };
  for (const rawLine of String(text || "").split("\n")) {
    const line = rawLine.trimEnd();
    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (heading) { flush(); out.push(heading[1].length <= 2 ? html`<h3>${inline(heading[2])}</h3>` : html`<h4>${inline(heading[2])}</h4>`); }
    else if (bullet || numbered) {
      const ordered = !bullet;
      if (!list || list.ordered !== ordered) { flush(); list = { ordered, items: [] }; }
      list.items.push(html`<li>${inline((bullet || numbered)[1])}</li>`);
    } else if (!line.trim()) flush();
    else { flush(); out.push(html`<p>${inline(line)}</p>`); }
  }
  flush();
  return out;
}
function inline(text) {
  const parts = [];
  const pattern = /(\*\*([^*]+)\*\*|\*([^*\n]+)\*|`([^`]+)`|\[([^\]]+)\]\((https:\/\/[^\s)]+)\)|(https:\/\/[^\s<>)\]]+))/g;
  let last = 0;
  let match;
  while ((match = pattern.exec(text))) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    if (match[2]) parts.push(html`<strong>${match[2]}</strong>`);
    else if (match[3]) parts.push(html`<em>${match[3]}</em>`);
    else if (match[4]) parts.push(html`<code>${match[4]}</code>`);
    else if (match[5] && safeUrl(match[6])) parts.push(html`<a href=${match[6]} target="_blank" rel="noopener noreferrer">${match[5]}</a>`);
    else if (match[7] && safeUrl(match[7])) parts.push(html`<a href=${match[7]} target="_blank" rel="noopener noreferrer">${hostOf(match[7]) || match[7]}</a>`);
    else parts.push(match[0]);
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

export const csvCell = (value) => {
  const text = String(value ?? "");
  // A leading =, +, - or @ would be read as a formula by a spreadsheet.
  const guarded = /^[=+\-@]/.test(text) ? "'" + text : text;
  return /[",\n]/.test(guarded) ? '"' + guarded.replace(/"/g, '""') + '"' : guarded;
};
export const toCsv = (rows) => rows.map((row) => row.map(csvCell).join(",")).join("\n");
