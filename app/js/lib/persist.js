// Saving. Projects live in the viewer's private space of the artifact database:
//   data/users/<viewer id>/settings | channel | ledger | p_<project id>
// Nobody else can read that path, the artifact's owner included. When the database is not
// available the studio keeps working in this browser only and says so in the header.
//
// Rules this file follows: nothing is written before the first read has answered, a document is
// written only when it changed, and one write at a time per document.

import { whenCap, viewerId } from "./caps.js";
import { getState, setState, onDirty, defaultSettings, defaultChannel, blankProject } from "./store.js";

const LOCAL_KEY = "greenlight-studio:v1";
const WRITE_DELAY = 900;
const MAX_DOC = 230000; // the platform caps a document at 256 KiB

let base = null;       // "data/users/<id>" once the cloud read has answered
let db = null;
const queue = new Map(); // doc key -> { timer, writing, again }
const touched = new Set(); // doc keys edited in this view before the cloud read answered

const clone = (value) => JSON.parse(JSON.stringify(value));
const setStorage = (patch) => setState((s) => ({ ...s, storage: { ...s.storage, ...patch } }));

/** Fills defaults into saved documents so older saves keep working as fields are added. */
function hydrateProject(doc) {
  const fresh = blankProject({ format: doc.format });
  const merged = { ...fresh, ...doc };
  for (const key of ["idea", "research", "script", "shots", "audio", "pack", "learn"]) merged[key] = { ...fresh[key], ...(doc[key] || {}) };
  return merged;
}

function adopt(docs, { keepTouched = false } = {}) {
  setState((s) => {
    const next = { ...s, projects: keepTouched ? { ...s.projects } : {} };
    if (keepTouched) for (const id of Object.keys(next.projects)) if (!touched.has("p_" + id)) delete next.projects[id];
    for (const doc of docs) {
      if (!doc || typeof doc !== "object") continue;
      if (doc.kind === "settings" && !(keepTouched && touched.has("settings"))) next.settings = { ...defaultSettings(), ...doc };
      else if (doc.kind === "channel" && !(keepTouched && touched.has("channel"))) next.channel = { ...defaultChannel(), ...doc };
      else if (doc.kind === "ledger" && Array.isArray(doc.entries) && !(keepTouched && touched.has("ledger"))) next.ledger = doc.entries;
      else if (doc.kind === "project" && doc.id && !(keepTouched && touched.has("p_" + doc.id))) next.projects[doc.id] = hydrateProject(doc);
    }
    return next;
  });
}

function readLocal() {
  try {
    const raw = globalThis.localStorage?.getItem(LOCAL_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}
let localTimer = null;
function writeLocalSoon() {
  clearTimeout(localTimer);
  localTimer = setTimeout(() => {
    try {
      const s = getState();
      const docs = [s.settings, s.channel, { kind: "ledger", entries: s.ledger }, ...Object.values(s.projects)];
      globalThis.localStorage?.setItem(LOCAL_KEY, JSON.stringify({ at: Date.now(), docs }));
    } catch { /* storage can be blocked or full; the header already says where data is kept */ }
  }, 1200);
}

function useLocal(note) {
  if (getState().storage.mode === "cloud") return;
  const local = readLocal();
  if (local && Array.isArray(local.docs) && getState().storage.mode === "loading") adopt(local.docs);
  setStorage({ mode: "local", note });
}

/** Called once at start. Resolves when the studio knows where its data lives. */
export async function loadAll() {
  onDirty(markDirty);
  const giveUp = setTimeout(() => useLocal("Your saved projects did not answer in 10 seconds, so this view is working in this browser only."), 10000);
  try {
    const [database, id] = await Promise.all([whenCap("db"), viewerId()]);
    if (!database || !id) {
      clearTimeout(giveUp);
      useLocal(getState().outsideViewer
        ? "Opened outside Claude, so projects are kept in this browser only."
        : "Saving to your Claude account is not available in this view, so projects are kept in this browser only.");
      return;
    }
    let snap = await database.collection("data/users/" + id).get();
    if (snap.docs.length === 0 && snap.metadata && snap.metadata.fromCache) {
      // An empty cached answer says nothing about what is stored. Ask once more before trusting it.
      await new Promise((r) => setTimeout(r, 2500));
      snap = await database.collection("data/users/" + id).get();
    }
    clearTimeout(giveUp);
    const late = getState().storage.mode === "local";
    const docs = snap.docs.map((d) => clone(d.data()));
    db = database;
    base = "data/users/" + id;
    if (docs.length === 0 && !late) {
      // Nothing saved in the account yet. If this browser holds work from an offline view, carry it over.
      const local = readLocal();
      if (local && Array.isArray(local.docs) && local.docs.some((d) => d && d.kind === "project")) {
        adopt(local.docs);
        for (const doc of local.docs) if (doc && doc.kind) touched.add(doc.kind === "project" ? "p_" + doc.id : doc.kind);
      }
    } else adopt(docs, { keepTouched: late });
    setStorage({ mode: "cloud", note: "", error: "" });
    for (const key of touched) schedule(key); // edits made while loading, now safe to save
    touched.clear();
  } catch (error) {
    clearTimeout(giveUp);
    useLocal("Your saved projects could not be read (" + (error && error.code ? error.code : "error") + "), so this view is working in this browser only.");
  }
}

function markDirty(key) {
  writeLocalSoon();
  if (getState().storage.mode !== "cloud") { touched.add(key); return; }
  schedule(key);
}

function schedule(key) {
  const entry = queue.get(key) || { timer: null, writing: false, again: false };
  queue.set(key, entry);
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => flush(key), WRITE_DELAY);
  setStorage({ pending: pendingCount() });
}
const pendingCount = () => [...queue.values()].filter((e) => e.timer || e.writing).length;

function documentFor(key) {
  const s = getState();
  if (key === "settings") return s.settings;
  if (key === "channel") return s.channel;
  if (key === "ledger") return { kind: "ledger", entries: s.ledger };
  const project = s.projects[key.slice(2)];
  if (!project) return undefined; // deleted
  let doc = project;
  if (JSON.stringify(doc).length > MAX_DOC) doc = { ...doc, script: { ...doc.script, versions: doc.script.versions.slice(0, 1) } };
  return doc;
}

async function flush(key) {
  const entry = queue.get(key);
  if (!entry || !db || !base) return;
  clearTimeout(entry.timer);
  entry.timer = null;
  if (entry.writing) { entry.again = true; return; }
  entry.writing = true;
  try {
    const doc = documentFor(key);
    const ref = db.doc(base + "/" + key);
    if (doc === undefined) await ref.delete();
    else if (JSON.stringify(doc).length > 250000) throw { code: "too_large", message: "This project is too large to save. Trim the script history or shot list." };
    else await ref.set(clone(doc));
    setStorage({ savedAt: Date.now(), error: "" });
  } catch (error) {
    setStorage({ error: (error && error.message) || "A save did not go through. It will be tried again with your next change." });
  } finally {
    entry.writing = false;
    if (entry.again) { entry.again = false; schedule(key); }
    setStorage({ pending: pendingCount() });
  }
}

/** Writes anything still waiting, right now. Used when the page is about to be hidden. */
export function flushAll() {
  for (const [key, entry] of queue) if (entry.timer) flush(key);
}
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushAll(); });
}
