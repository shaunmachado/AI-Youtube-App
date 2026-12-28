// Builds the text of everything the studio can hand over as a file or a copy: the upload sheet,
// the description, the spoken script, the shot list and the whole project. Pure functions only:
// a project goes in, a string comes out. Nothing here reads the store or touches the page.

import { spokenText, scriptSections, toCsv, safeUrl, hostOf } from "./format.js";

const EXTENSIONS = new Set(["txt", "csv", "json", "md"]);

/** "QWERTY was never about speed" -> "qwerty-was-never-about-speed" */
export function slug(text, fallback = "video") {
  const out = String(text || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48).replace(/-+$/, "");
  return out || fallback;
}
/** A safe file name for an export. Only .txt, .csv, .json and .md are ever produced. */
export function fileName(project, suffix, ext = "txt") {
  const extension = EXTENSIONS.has(ext) ? ext : "txt";
  const title = (project && (project.pack && project.pack.title)) || (project && project.title) || "";
  return slug(title) + (suffix ? "-" + slug(suffix, "export") : "") + "." + extension;
}

// ---- chapters ---------------------------------------------------------------

/** 75 -> "1:15", 3725 -> "1:02:05" (the form YouTube reads as a chapter time). */
export function stamp(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? h + ":" + String(m).padStart(2, "0") + ":" + String(r).padStart(2, "0") : m + ":" + String(r).padStart(2, "0");
}

const GENERIC_OPENER = /^(hook|opening|cold open|intro|introduction|teaser)$/i;

/**
 * Chapters YouTube will accept, built from the script's "## " sections: the first at 0:00,
 * at least three, each at least ten seconds. Sections too short to stand alone are folded into
 * a neighbour. Returns { chapters: [{ title, start, seconds }], reason } where `reason` says why
 * no chapters are offered (and is empty when they are).
 */
export function chapterList(script, wpm = 150, { minSeconds = 10, minCount = 3 } = {}) {
  const sections = scriptSections(script, wpm).filter((section) => section.seconds > 0);
  if (!sections.length) return { chapters: [], reason: "Chapters are built from the section headings in your script, and there is no script yet." };
  const merged = [];
  for (const section of sections) {
    const last = merged[merged.length - 1];
    if (last && (last.seconds < minSeconds || section.seconds < minSeconds)) {
      // Fold the two together and keep the name of the longer part.
      if (section.seconds > last.longest) { last.title = section.title; last.longest = section.seconds; }
      last.seconds += section.seconds;
    } else merged.push({ title: section.title, seconds: section.seconds, longest: section.seconds });
  }
  const usable = merged.filter((chapter) => chapter.seconds >= minSeconds);
  if (merged.length < minCount || usable.length < merged.length) {
    const count = usable.length;
    return { chapters: [], reason: "YouTube only shows chapters when there are at least " + minCount + ", each " + minSeconds + " seconds or longer, starting at 0:00. This script has " + count + (count === 1 ? " section" : " sections") + " that long, so none are offered." };
  }
  let at = 0;
  const chapters = merged.map((chapter, index) => {
    const title = index === 0 && GENERIC_OPENER.test(chapter.title.trim()) ? "Intro" : chapter.title.trim();
    const out = { title: title.replace(/\s+/g, " ").slice(0, 80), start: Math.round(at), seconds: chapter.seconds };
    at += chapter.seconds;
    return out;
  });
  return { chapters, reason: "" };
}
export const chaptersBlock = (chapters) => ["Chapters", ...chapters.map((chapter) => stamp(chapter.start) + " " + chapter.title)].join("\n");

// ---- description blocks -----------------------------------------------------

const isHeadingLine = (line, heading) => line.trim().toLowerCase().replace(/:$/, "") === heading.toLowerCase();

/**
 * Puts a block (a heading line and the lines under it) into a description. If a block with the
 * same heading is already there it is replaced in place, up to the next blank line; otherwise it
 * goes in front of `before` (another heading) when that exists, or at the end.
 */
export function upsertBlock(text, heading, block, before = "") {
  const lines = String(text || "").split("\n");
  const fresh = String(block).split("\n");
  const start = lines.findIndex((line) => isHeadingLine(line, heading));
  if (start >= 0) {
    let end = start + 1;
    while (end < lines.length && lines[end].trim() !== "") end++;
    lines.splice(start, end - start, ...fresh);
    return lines.join("\n");
  }
  if (before) {
    const at = lines.findIndex((line) => isHeadingLine(line, before));
    if (at >= 0) { lines.splice(at, 0, ...fresh, ""); return lines.join("\n"); }
  }
  const body = lines.join("\n").replace(/\s+$/, "");
  return body ? body + "\n\n" + fresh.join("\n") : fresh.join("\n");
}
export const hasBlock = (text, heading) => String(text || "").split("\n").some((line) => isHeadingLine(line, heading));

/** The sources a description should credit: claims marked "use" that carry an https link. */
export function sourcesList(project) {
  const seen = new Set();
  const out = [];
  for (const claim of (project.research && project.research.claims) || []) {
    const url = safeUrl(claim && claim.url);
    if (!claim || !claim.use || !url || seen.has(normalUrl(url))) continue;
    seen.add(normalUrl(url));
    out.push({ label: String(claim.publisher || hostOf(url) || "Source").replace(/\s+/g, " ").trim().slice(0, 120), url, opened: !!claim.opened });
  }
  return out;
}
export const sourcesBlock = (sources) => ["Sources", ...sources.map((source) => source.label.replace(/[:\s]+$/, "") + " " + source.url)].join("\n");

const normalUrl = (url) => String(url || "").trim().replace(/[).,;:!?'"\]]+$/, "").replace(/\/+$/, "").replace(/^https:\/\/www\./i, "https://").toLowerCase();
/** Every https link written in a piece of text. */
export function linksIn(text) {
  return (String(text || "").match(/https?:\/\/[^\s<>"']+/gi) || []).map((url) => url.replace(/[).,;:!?'"\]]+$/, ""));
}
/** Links in the description that are not in this video's research. Claude is told to add none,
 *  so anything listed here should be opened and checked before it is published. */
export function unknownLinks(description, project) {
  const known = new Set(((project.research && project.research.claims) || []).map((claim) => normalUrl(claim && claim.url)).filter(Boolean));
  const out = [];
  for (const url of linksIn(description)) if (!known.has(normalUrl(url)) && !out.includes(url)) out.push(url);
  return out;
}

// ---- the files ---------------------------------------------------------------

export const tagList = (tags) => String(tags || "").split(/[,\n]/).map((tag) => tag.trim()).filter(Boolean);

export const descriptionText = (project) => String((project.pack && project.pack.description) || "").trim() + "\n";

/** Everything the upload form asks for, in the order it asks. */
export function uploadSheet(project) {
  const pack = project.pack || {};
  const alternates = (pack.titles || []).filter((entry) => entry && entry.alt && entry.title && entry.title !== pack.title).map((entry) => entry.title);
  const thumbs = (pack.thumbs || []).filter((thumb) => thumb && (thumb.text || thumb.concept));
  const disclosure = disclosureVerdict(pack.disclosure);
  const parts = [
    "TITLE\n" + (pack.title || project.title || "(not chosen yet)"),
    alternates.length ? "TITLES TO TEST AGAINST IT\n" + alternates.join("\n") : "",
    thumbs.length ? "THUMBNAIL\n" + thumbs.map((thumb, n) => (n + 1) + ". " + [thumb.text ? "Text: " + thumb.text : "", thumb.concept, thumb.asset && safeUrl(thumb.asset.url) ? "Picture: " + thumb.asset.url : ""].filter(Boolean).join(" | ")).join("\n") : "",
    "DESCRIPTION\n" + (String(pack.description || "").trim() || "(empty)"),
    "TAGS\n" + (tagList(pack.tags).join(", ") || "(none)"),
    "PINNED COMMENT\n" + (String(pack.pinned || "").trim() || "(none)"),
    "ALTERED CONTENT QUESTION\n" + (disclosure === "yes" ? "Answer Yes in YouTube Studio." : disclosure === "no" ? "No disclosure is required for this video." : "(not answered yet)"),
  ];
  return parts.filter(Boolean).join("\n\n") + "\n";
}

/** "yes" when any of the three answers is yes, "no" when all three are no, "" until then. */
export function disclosureVerdict(disclosure) {
  const d = disclosure && typeof disclosure === "object" ? disclosure : {};
  const answers = [d.person, d.footage, d.scene];
  if (answers.includes("yes")) return "yes";
  return answers.every((answer) => answer === "no") ? "no" : "";
}

/** The words to say, and nothing else: headings, [notes] and [C3] source tags removed. */
export function scriptText(project) {
  const text = spokenText((project.script && project.script.text) || "");
  return text.split("\n").map((line) => line.replace(/[ \t]+/g, " ").replace(/ ([.,;:!?])/g, "$1").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

const assetCells = (asset) => [asset ? String(asset.status || (asset.jobId ? "pending" : "")) : "", asset ? safeUrl(asset.url) : ""];
export function shotListCsv(project) {
  const rows = [["Shot", "Section", "Seconds", "Treatment", "Spoken line", "What we see", "Image prompt", "Motion prompt", "Still", "Still link", "Clip", "Clip link"]];
  for (const shot of (project.shots && project.shots.list) || []) {
    rows.push([shot.n, shot.section, shot.seconds, shot.treatment, shot.line, shot.visual, shot.imagePrompt, shot.motionPrompt, ...assetCells(shot.still), ...assetCells(shot.clip)]);
  }
  return toCsv(rows) + "\n";
}

export const projectJson = (project) => JSON.stringify(project, null, 2) + "\n";
