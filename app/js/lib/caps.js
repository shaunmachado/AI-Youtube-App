// Platform capabilities. The page runs inside a Claude artifact viewer, which hands these out
// through claude.use(name). Any of them can be null (not signed in, not allowed, opened outside
// the viewer), so every feature checks for null and the page still renders without them.
//
//   sample     ask Claude on the viewer's own Claude account (no API key)
//   mcp        call the viewer's own connectors; we use the one named "Higgsfield"
//   db + user  private saved projects under data/users/<viewer id>
//   downloads  save an export as a file
//   tts        read a script aloud
//   embed      show a connector's own widget (Higgsfield's gallery) inside the page

import { setState } from "./store.js";

const NAMES = ["sample", "mcp", "db", "user", "downloads", "tts", "embed"];

/** The live capability namespaces. Filled in as each one resolves; null means unavailable. */
export const caps = { sample: null, mcp: null, db: null, user: null, downloads: null, tts: null, embed: null, uid: null, limits: null };

const waiters = new Map();
/** Resolves once the named capability has answered (with the namespace or null). */
export function whenCap(name) {
  if (!waiters.has(name)) waiters.set(name, deferred());
  return waiters.get(name).promise;
}
function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

export function resolveCaps() {
  const host = globalThis.claude;
  const settle = (name, value) => {
    caps[name] = value ?? null;
    if (!waiters.has(name)) waiters.set(name, deferred());
    waiters.get(name).resolve(caps[name]);
    setState((s) => ({ ...s, caps: { ...s.caps, [name]: caps[name] ? "on" : "off" } }));
  };
  if (!host || typeof host.use !== "function") {
    for (const name of NAMES) settle(name, null);
    setState((s) => ({ ...s, outsideViewer: true }));
    return;
  }
  for (const name of NAMES) {
    Promise.resolve().then(() => host.use(name)).then((ns) => settle(name, ns), () => settle(name, null));
  }
  // What this view lets Claude do (web search, model tiers). Local and free; asks the viewer nothing.
  whenCap("sample").then(async (sample) => {
    if (!sample || typeof sample.limits !== "function") return;
    try {
      caps.limits = await sample.limits();
      setState((s) => ({ ...s, caps: { ...s.caps, webSearch: caps.limits?.webSearch ? "on" : "off" } }));
    } catch { /* limits are optional */ }
  });
}

/** The viewer's id for private storage, or null when not signed in. */
export async function viewerId() {
  if (caps.uid) return caps.uid;
  const user = await whenCap("user");
  if (!user || typeof user.id !== "function") return null;
  try { caps.uid = await user.id(); } catch { caps.uid = null; }
  return caps.uid;
}
