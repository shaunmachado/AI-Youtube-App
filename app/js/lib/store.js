// One in-memory store for the whole studio, with a tiny subscribe hook for Preact.
// State is replaced, never mutated in place. Saved data is four kinds of document:
// "settings", "channel", "ledger" and one "p_<id>" per video project (see persist.js).

import { useState, useEffect, useRef } from "../vendor/preact-htm.js";
import { uid } from "./format.js";

export const STAGES = [
  { id: "idea", num: "01", name: "Idea", lede: "Find an angle worth making and a promise the title can keep." },
  { id: "research", num: "02", name: "Research", lede: "Collect claims with sources before a word of script exists." },
  { id: "script", num: "03", name: "Script", lede: "Write for the ear, to a length, from the research only." },
  { id: "shots", num: "04", name: "Shots", lede: "Decide what each line looks like and what it is allowed to cost." },
  { id: "produce", num: "05", name: "Produce", lede: "Quote, greenlight and generate on Higgsfield, cheapest first." },
  { id: "package", num: "06", name: "Package", lede: "Title, thumbnail, description and the upload checklist." },
];

export const FORMATS = {
  short: { label: "Short", blurb: "30 to 60 seconds, vertical. One idea, one payoff, loops.", targetSec: 45, aspect: "9:16", budget: 130 },
  explainer: { label: "Explainer", blurb: "6 to 10 minutes, landscape. One question answered properly.", targetSec: 480, aspect: "16:9", budget: 300 },
  sketch: { label: "Comedy sketch", blurb: "1 to 3 minutes. One premise, heightened three times.", targetSec: 90, aspect: "16:9", budget: 220 },
};

export function defaultSettings() {
  return {
    kind: "settings",
    model: "fable",          // fable | best | balanced  (see claude.js)
    effort: "high",          // low | medium | high
    lightForSmallJobs: true, // titles, tags and prompt tweaks run on the balanced tier
    wpm: 150,
    theme: "auto",           // auto | light | dark
    ttsVoice: "rounded",
    stillTier: "standard",   // which image tier new stills use (pricing.js IMAGE_TIERS)
    draftStills: true,       // generate cheap drafts first, finalise only approved shots
    prices: {},              // live quotes: tier key -> { credits, at }
    monthlyCap: 0,           // optional: warn when this many credits were spent this month
    higgsLast: null,         // the last balance Higgsfield reported: { credits, plan, at }
    last: { projectId: null, stage: "idea" },
  };
}

export function defaultChannel() {
  return {
    kind: "channel",
    name: "", premise: "", audience: "", tone: "", lane: "mixed", // informative | comedic | mixed
    voiceSample: "",   // a paragraph in the creator's own words, so drafts sound like them
    style: "",         // the visual style bible prepended to every image and video prompt
    characters: "",    // recurring characters or world, described once
    never: "",         // things this channel never does
    updatedAt: 0,
  };
}

export function blankProject({ title = "", format = "explainer", seed = "" } = {}) {
  const f = FORMATS[format] || FORMATS.explainer;
  const now = Date.now();
  return {
    kind: "project", id: uid("v"), title, format, targetSec: f.targetSec, aspect: f.aspect, budget: f.budget,
    createdAt: now, updatedAt: now,
    idea: { seed, angles: [], chosen: -1, promise: "", hook: "" },
    research: { brief: "", claims: [], sources: [], questions: [], searched: null, verifiedAt: 0, premise: null },
    script: { outline: [], missing: [], text: "", versions: [], review: null, hooks: [] },
    shots: { list: [], notes: "" },
    audio: { mode: "own", voiceId: "", voiceName: "", takes: [], music: null },
    pack: { titles: [], title: "", thumbs: [], description: "", tags: "", pinned: "", disclosure: null, checks: {} },
    learn: { metrics: {}, notes: "" },
  };
}

let state = {
  caps: {},                // name -> "on" | "off"; missing means still resolving
  outsideViewer: false,
  storage: { mode: "loading", note: "", savedAt: 0, pending: 0, error: "" }, // loading | cloud | local
  route: { view: "home", projectId: null, stage: "idea" },                    // view: home | channel | project | ledger
  settings: defaultSettings(),
  channel: defaultChannel(),
  projects: {},
  ledger: [],              // newest first: { id, at, projectId, what, model, credits, jobs, note }
  higgs: { status: "unknown", credits: null, plan: "", checkedAt: 0, error: null },
  claude: { status: "unknown", calls: 0, lastModel: "", reason: "" },
  tasks: {},               // key -> { running, label, text, error, startedAt }
  toasts: [],
  dialog: null,            // { type, ...props } rendered by ui/shell.js
  drawer: null,            // "settings" | null
};

const listeners = new Set();
const dirtyListeners = new Set();

export const getState = () => state;
export function setState(update) {
  const next = typeof update === "function" ? update(state) : { ...state, ...update };
  if (next === state) return;
  state = next;
  for (const fn of [...listeners]) fn(state);
}
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** persist.js registers here to hear which saved document changed. */
export function onDirty(fn) { dirtyListeners.add(fn); return () => dirtyListeners.delete(fn); }
const dirty = (key) => { for (const fn of dirtyListeners) fn(key); };

function same(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.is(a[k], b[k]));
}

/** Re-renders the component when the selected slice changes (shallow compare). */
export function useStore(selector = (s) => s) {
  const [, bump] = useState(0);
  const pick = useRef(selector);
  pick.current = selector;
  const value = selector(state);
  const seen = useRef(value);
  seen.current = value;
  useEffect(() => {
    const check = () => {
      const next = pick.current(state);
      if (!same(next, seen.current)) { seen.current = next; bump((n) => n + 1); }
    };
    check(); // catch a change that landed between the first render and this effect
    return subscribe(check);
  }, []);
  return value;
}

// ---- navigation and chrome -------------------------------------------------

export function go(route) {
  setState((s) => ({ ...s, route: { ...s.route, ...route }, drawer: null }));
  const r = state.route;
  if (r.view === "project" && r.projectId) updateSettings({ last: { projectId: r.projectId, stage: r.stage } });
}
export const openProject = (id, stage) => go({ view: "project", projectId: id, stage: stage || state.route.stage || "idea" });

export function toast(text, kind = "go") {
  const id = uid("t");
  setState((s) => ({ ...s, toasts: [...s.toasts.slice(-3), { id, text: String(text), kind }] }));
  setTimeout(() => setState((s) => ({ ...s, toasts: s.toasts.filter((t) => t.id !== id) })), kind === "cut" ? 9000 : 4500);
}
export const openDialog = (dialog) => setState((s) => ({ ...s, dialog }));
export const closeDialog = () => setState((s) => ({ ...s, dialog: null }));
export const setDrawer = (drawer) => setState((s) => ({ ...s, drawer }));

/** Promise-based confirm, since confirm() is blocked inside the viewer. Resolves true or false. */
export function confirmAction({ title, body, confirm = "Confirm", danger = false }) {
  return new Promise((resolve) => openDialog({ type: "confirm", title, body, confirm, danger, resolve }));
}

// ---- saved data ------------------------------------------------------------

export function updateSettings(patch) {
  setState((s) => ({ ...s, settings: { ...s.settings, ...(typeof patch === "function" ? patch(s.settings) : patch) } }));
  dirty("settings");
}
export function updateChannel(patch) {
  setState((s) => ({ ...s, channel: { ...s.channel, ...patch, updatedAt: Date.now() } }));
  dirty("channel");
}

export function createProject(init) {
  const project = blankProject(init);
  if (init && init.budget) project.budget = init.budget;
  setState((s) => ({ ...s, projects: { ...s.projects, [project.id]: project } }));
  dirty("p_" + project.id);
  return project.id;
}
/** Adds a complete project object (used by "load the example" and by import). */
export function insertProject(project) {
  const copy = { ...structuredClone(project), id: uid("v"), kind: "project", createdAt: Date.now(), updatedAt: Date.now() };
  setState((s) => ({ ...s, projects: { ...s.projects, [copy.id]: copy } }));
  dirty("p_" + copy.id);
  return copy.id;
}
/** mutate(draft) edits a private copy of the project; the copy then replaces the stored one. */
export function updateProject(id, mutate) {
  const current = state.projects[id];
  if (!current) return;
  const draft = structuredClone(current);
  mutate(draft);
  draft.updatedAt = Date.now();
  setState((s) => ({ ...s, projects: { ...s.projects, [id]: draft } }));
  dirty("p_" + id);
}
export function deleteProject(id) {
  setState((s) => {
    const projects = { ...s.projects };
    delete projects[id];
    const route = s.route.projectId === id ? { view: "home", projectId: null, stage: "idea" } : s.route;
    return { ...s, projects, route };
  });
  dirty("p_" + id);
}
export const getProject = (id) => state.projects[id] || null;

export function addLedger(entry) {
  const row = { id: uid("l"), at: Date.now(), credits: 0, ...entry };
  setState((s) => ({ ...s, ledger: [row, ...s.ledger].slice(0, 400) }));
  dirty("ledger");
  return row.id;
}
export function patchLedger(id, patch) {
  setState((s) => ({ ...s, ledger: s.ledger.map((row) => (row.id === id ? { ...row, ...patch } : row)) }));
  dirty("ledger");
}
/** Credits charged to one project so far (sum of its ledger rows). */
export const spentOn = (projectId, ledger = state.ledger) =>
  ledger.reduce((total, row) => total + (row.projectId === projectId ? Number(row.credits) || 0 : 0), 0);
export function spentThisMonth(ledger = state.ledger) {
  const start = new Date(); start.setDate(1); start.setHours(0, 0, 0, 0);
  return ledger.reduce((total, row) => total + (row.at >= start.getTime() ? Number(row.credits) || 0 : 0), 0);
}

// ---- long-running work -----------------------------------------------------
// A task is one Claude or Higgsfield job the viewer started. It lives in the store, not in a
// component, so moving between stages never loses a running call or its streamed text.

const controllers = new Map();
const setTask = (key, patch) => setState((s) => ({ ...s, tasks: { ...s.tasks, [key]: { ...(s.tasks[key] || {}), ...patch } } }));

/** Runs fn({ signal, onText, note }) under a key. Returns fn's value, or undefined if it failed or was stopped. */
export async function runTask(key, label, fn) {
  if (state.tasks[key]?.running) return undefined;
  const controller = new AbortController();
  controllers.set(key, controller);
  setTask(key, { running: true, label, text: "", note: "", error: null, startedAt: Date.now() });
  try {
    const value = await fn({
      signal: controller.signal,
      onText: ({ text }) => setTask(key, { text }),
      note: (note) => setTask(key, { note }),
    });
    setTask(key, { running: false, text: "", note: "" });
    return value;
  } catch (error) {
    const cancelled = error && error.code === "cancelled";
    setTask(key, { running: false, note: "", error: cancelled ? null : normalizeError(error) });
    return undefined;
  } finally {
    controllers.delete(key);
  }
}
export function stopTask(key) { controllers.get(key)?.abort(); }
export const clearTaskError = (key) => setTask(key, { error: null });
export function useTask(key) {
  const task = useStore((s) => s.tasks[key]) || {};
  return {
    running: !!task.running, label: task.label || "", text: task.text || "", note: task.note || "", error: task.error || null,
    run: (label, fn) => runTask(key, label, fn),
    stop: () => stopTask(key),
    clearError: () => clearTaskError(key),
  };
}
function normalizeError(error) {
  if (error && typeof error === "object" && "code" in error) {
    return { code: String(error.code), message: String(error.message || ""), text: error.text || "", source: error.source || "", reason: error.reason || "", retryable: !!error.retryable };
  }
  return { code: "page_error", message: String(error && error.message ? error.message : error), source: "page" };
}

// ---- derived ---------------------------------------------------------------

/** "empty" | "part" | "done" for each stage of a project. Drives the rail lamps and slate bars. */
export function stageStatus(project) {
  const p = project;
  const shots = p.shots.list;
  const makeable = shots.filter((shot) => shot.treatment !== "card");
  const ready = makeable.filter((shot) => (shot.treatment === "still" ? shot.still?.approved : shot.clip?.status === "completed"));
  const anyJob = shots.some((shot) => shot.still?.jobId || shot.clip?.jobId) || p.audio.takes.length > 0;
  const words = (p.script.text.match(/\S+/g) || []).length;
  const targetWords = (p.targetSec / 60) * 150;
  return {
    idea: p.idea.promise && p.title ? "done" : p.idea.angles.length || p.idea.seed ? "part" : "empty",
    research: p.research.claims.filter((c) => c.use).length >= 3 || p.research.premise ? "done" : p.research.brief || p.research.claims.length ? "part" : "empty",
    script: words >= targetWords * 0.6 ? "done" : words ? "part" : "empty",
    shots: shots.length ? "done" : "empty",
    produce: makeable.length && ready.length === makeable.length ? "done" : anyJob ? "part" : "empty",
    package: p.pack.title && p.pack.description ? "done" : p.pack.titles.length || p.pack.description ? "part" : "empty",
  };
}
