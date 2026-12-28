// Talking to Higgsfield. Calls go through the viewer's own "Higgsfield" connector in Claude
// (the `mcp` capability), so there is no Higgsfield key in this app either.
//
// Money rules for everything in this file:
//   - estimate_*_cost calls are free and submit nothing. Anything named submit* spends credits.
//   - submit* is only ever called from production.js after the viewer pressed a Greenlight button.
//   - a submit that fails ambiguously (the connection dropped mid-call) is never retried here,
//     because the jobs may have started. The caller tells the viewer to check before trying again.

import { whenCap } from "./caps.js";
import { getState, setState, updateSettings } from "./store.js";
import { extractJSON } from "./format.js";

export const SERVER = "Higgsfield";
/** Every tool the page may call. The artifact's declaration must list the same names. */
export const TOOLS = ["balance", "estimate_image_cost", "estimate_video_cost", "estimate_audio_cost",
  "generate_image_batch", "generate_video_batch", "generate_audio_batch", "jobs_wait", "list_voices",
  "show_generation_by_ids", "upscale_video"];

const CONTEXT = "Producing planned shots for a YouTube video in a production studio app.";
const TERMINAL = new Set(["completed", "failed", "nsfw", "ip_detected", "canceled", "cancelled", "error", "not_found"]);
const CONNECTION_CODES = new Set(["server_not_connected", "needs_reauth", "selection_required", "server_not_found", "not_in_manifest", "blocked_by_policy", "not_granted", "capability_disabled", "capability_removed", "held_export", "consent_required", "unavailable"]);

export const isTerminal = (status) => TERMINAL.has(String(status || "").toLowerCase());
const setHiggs = (patch) => setState((s) => ({ ...s, higgs: { ...s.higgs, ...patch } }));

/** The JSON a tool answered with, wherever the connector put it. */
function payloadOf(result) {
  if (result && result.structuredContent && typeof result.structuredContent === "object") return result.structuredContent;
  if (result && result.payload && typeof result.payload === "object") return result.payload;
  const texts = ((result && result.content) || []).filter((block) => block && block.type === "text").map((block) => String(block.text || ""));
  if (result && typeof result.payload === "string") texts.unshift(result.payload);
  for (const text of texts) {
    const value = extractJSON(text);
    if (value && typeof value === "object") return value;
  }
  return { text: texts.join("\n") };
}

async function call(tool, input, { signal } = {}) {
  const mcp = await whenCap("mcp");
  if (!mcp) {
    setHiggs({ status: "off", error: { code: "unavailable" } });
    throw { code: "unavailable", message: "Connectors are not available in this view.", source: "higgsfield" };
  }
  try {
    const result = await mcp.callTool(SERVER, tool, input || {}, signal ? { cache: false, signal } : { cache: false });
    if (getState().higgs.status !== "on") setHiggs({ status: "on", error: null });
    return payloadOf(result);
  } catch (error) {
    const code = error && error.code ? String(error.code) : "upstream_error";
    if (CONNECTION_CODES.has(code)) setHiggs({ status: "off", error: { code, message: String((error && error.message) || "") } });
    throw { code, message: String((error && error.message) || ""), retryable: !!(error && error.retryable), retryAfterMs: error && error.retryAfterMs, source: "higgsfield", tool };
  }
}

/**
 * Reads credits and plan. Free. Updates the header pill and the Higgsfield credits section, and
 * keeps the answer in settings so the next visit can show "when last checked" without a call
 * (the first Higgsfield call of a visit waits for a click, because Claude may ask to allow it).
 */
export async function refreshBalance({ signal } = {}) {
  setHiggs({ status: getState().higgs.status === "on" ? "on" : "checking" });
  const data = await call("balance", {}, { signal });
  const number = Number(data.credits);
  const credits = Number.isFinite(number) ? number : null;
  const plan = String(data.subscription_plan_type || "").slice(0, 40);
  const checkedAt = Date.now();
  setHiggs({ status: "on", credits, plan, checkedAt, error: null });
  if (credits != null) updateSettings({ higgsLast: { credits, plan, at: checkedAt } });
  return getState().higgs;
}

/** A free quote for one request. kind: "image" | "video" | "audio". Returns { credits, model, ref }. */
export async function quote(kind, params, { signal } = {}) {
  const data = await call("estimate_" + kind + "_cost", { params, context: CONTEXT }, { signal });
  const credits = Number(data && data.cost && (data.cost.credits_exact ?? data.cost.credits));
  if (!Number.isFinite(credits)) throw { code: "tool_error", message: (data && data.text) || "Higgsfield did not return a price for this request.", source: "higgsfield", tool: "estimate_" + kind + "_cost" };
  const adjusted = data.adjustments && data.adjustments["params.model"];
  return { credits, model: (adjusted && adjusted.used) || params.model, ref: data.quote_ref || "" };
}

/**
 * Submits up to 12 generations of one kind. SPENDS CREDITS.
 * requests: [{ index, params }]. Returns [{ index, job_id, status }] for the ones that started,
 * and throws { code: "unlim_choice", choice } when Higgsfield asks whether to use an unlimited
 * allowance instead of credits (answer by passing useUnlim true or false).
 */
export async function submit(kind, requests, { signal, useUnlim } = {}) {
  const body = requests.slice(0, 12).map((request) => ({
    index: request.index,
    params: useUnlim === undefined ? request.params : { ...request.params, use_unlim: !!useUnlim },
  }));
  const data = await call("generate_" + kind + "_batch", { requests: body, context: CONTEXT }, { signal });
  if (data && data.unlim_choice) throw { code: "unlim_choice", choice: data.unlim_choice, message: "Higgsfield asks which balance should pay.", source: "higgsfield" };
  const jobs = Array.isArray(data && data.jobs) ? data.jobs.filter((job) => job && job.job_id) : [];
  const failed = Array.isArray(data && data.jobs) ? data.jobs.filter((job) => job && !job.job_id) : [];
  if (!jobs.length) {
    const reason = (failed[0] && (failed[0].error || failed[0].message)) || (data && (data.error || data.message || data.text)) || "Higgsfield did not start any of these.";
    throw { code: "tool_error", message: String(typeof reason === "string" ? reason : JSON.stringify(reason)).slice(0, 600), source: "higgsfield", tool: "generate_" + kind + "_batch" };
  }
  return { jobs: jobs.map((job) => ({ index: Number(job.index), job_id: String(job.job_id), status: String(job.status || "pending") })), rejected: failed };
}

/**
 * Waits for jobs to finish, calling onUpdate(jobs) after every poll. Each poll is a long-poll of
 * up to 15 seconds on Higgsfield's side. Stops when all are done, on abort, or after maxMinutes.
 * Returns the last known list: [{ index, job_id, status, result_url, file_name, error, type, model }].
 */
export async function waitForJobs(jobs, { signal, onUpdate, maxMinutes = 12 } = {}) {
  const known = new Map(jobs.map((job) => [job.job_id, { ...job }]));
  const deadline = Date.now() + maxMinutes * 60000;
  let failures = 0;
  while (Date.now() < deadline) {
    if (signal && signal.aborted) throw { code: "cancelled", message: "Stopped waiting.", source: "higgsfield" };
    const open = [...known.values()].filter((job) => !isTerminal(job.status));
    if (!open.length) break;
    let data;
    try {
      data = await call("jobs_wait", { jobs: open.slice(0, 12).map((job) => ({ index: job.index, job_id: job.job_id })), timeout_seconds: 15 }, { signal });
      failures = 0;
    } catch (error) {
      if (error.code === "cancelled" || CONNECTION_CODES.has(error.code)) throw error;
      // A read that failed can be tried again a little later; give up after three in a row.
      if (++failures >= 3) throw error;
      await sleep(Math.min(error.retryAfterMs || 4000, 15000), signal);
      continue;
    }
    for (const job of (data && data.jobs) || []) {
      if (!job || !job.job_id || !known.has(job.job_id)) continue;
      known.set(job.job_id, { ...known.get(job.job_id), ...job, status: String(job.status || "pending").toLowerCase() });
    }
    if (onUpdate) onUpdate([...known.values()]);
    if (data && data.all_terminal === false) await sleep(Math.min(Math.max(Number(data.poll_after_seconds) || 2, 1), 10) * 1000, signal);
  }
  return [...known.values()];
}

/** One immediate status check for jobs left over from an earlier visit. */
export async function snapshotJobs(jobs, { signal } = {}) {
  const out = [];
  for (let i = 0; i < jobs.length; i += 12) {
    const data = await call("jobs_wait", { jobs: jobs.slice(i, i + 12).map((job, n) => ({ index: job.index ?? i + n, job_id: job.job_id })), timeout_seconds: 0 }, { signal });
    for (const job of (data && data.jobs) || []) if (job && job.job_id) out.push({ ...job, status: String(job.status || "pending").toLowerCase() });
  }
  return out;
}

export async function listVoices({ signal } = {}) {
  const data = await call("list_voices", { size: 40 }, { signal });
  return (Array.isArray(data && data.voices) ? data.voices : []).map((voice) => ({
    id: String(voice.voice_id || ""), type: String(voice.voice_type || "preset"), name: String(voice.name || "Voice"), gender: String(voice.gender || ""), preview: String(voice.preview_url || ""),
  })).filter((voice) => voice.id);
}

/** Upscales a finished clip to 1080p with Topaz. SPENDS CREDITS (about 3 per 5 seconds). */
export async function upscaleClip(jobId, { signal } = {}) {
  const data = await call("upscale_video", { params: { provider: "topaz", video_id: jobId, resolution: "1080p" } }, { signal });
  const id = (data && (data.job_id || (data.jobs && data.jobs[0] && data.jobs[0].job_id))) || "";
  if (!id) throw { code: "tool_error", message: (data && data.text) || "The upscale did not start.", source: "higgsfield", tool: "upscale_video" };
  return { index: 0, job_id: String(id), status: "pending" };
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    if (signal) signal.addEventListener("abort", () => { clearTimeout(timer); reject({ code: "cancelled", message: "Stopped.", source: "higgsfield" }); }, { once: true });
  });
}

/** Viewer-facing words for a failed Higgsfield call: { title, body, canRetry }. */
export function higgsErrorCopy(error) {
  const said = error && error.message ? " Higgsfield said: " + String(error.message).slice(0, 300) : "";
  switch (error && error.code) {
    case "unavailable": case "not_granted": case "capability_disabled": case "capability_removed":
      return { title: "Connectors are not available here", body: "Open this studio inside Claude while signed in to reach Higgsfield. Planning and writing still work.", canRetry: false };
    case "held_export":
      return { title: "Higgsfield cannot run from this page", body: error.message || "Connectors are held for this artifact in your account.", canRetry: false };
    case "server_not_connected": case "server_not_found":
      return { title: "Higgsfield is not connected", body: "Add or connect the Higgsfield connector in Claude under Settings, Connectors, then check again here.", canRetry: true, steps: "connect" };
    case "needs_reauth":
      return { title: "Higgsfield needs you to sign in again", body: "Reconnect Higgsfield in Claude under Settings, Connectors, then check again here.", canRetry: true, steps: "reconnect" };
    case "consent_required":
      return { title: "Higgsfield is not allowed for this studio yet", body: "Claude asked whether this page may use your Higgsfield connector and did not get a yes. Try again and choose Allow.", canRetry: true };
    case "selection_required":
      return { title: "Choose which Higgsfield connector to use", body: "You have more than one connector with this name. Pick one in the prompt Claude shows, then try again.", canRetry: true };
    case "not_in_manifest":
      return { title: "Higgsfield was not allowed for this studio", body: "You declined the prompt that lets this page use your Higgsfield connector, or switched it off for this page. Reload this page and choose Allow when Claude asks.", canRetry: false };
    case "blocked_by_policy":
      return { title: "This Higgsfield action is unavailable", body: "This tool is not offered to pages on your account. You can still run the same prompt in Higgsfield directly.", canRetry: false };
    case "approval_required":
      return { title: "Waiting for your approval", body: "Claude asked you to approve this Higgsfield action and got no answer. Press the button again and choose Allow.", canRetry: true };
    case "rate_limited":
      return { title: "Too many Higgsfield requests", body: "Wait a few seconds, then try again.", canRetry: true };
    case "insufficient":
      return { title: "Not enough credits", body: error.message || "Your balance does not cover this batch. Trim the batch or top up in Higgsfield.", canRetry: false };
    case "tool_error":
      return { title: "Higgsfield turned this down", body: "Nothing was charged for the items it rejected." + said, canRetry: true };
    case "unknown_outcome":
      return { title: "The connection dropped while submitting", body: "Higgsfield may or may not have started this batch. Open your Higgsfield library and check before greenlighting it again, so you are not charged twice.", canRetry: false };
    case "response_too_large":
      return { title: "The answer was too large to pass on", body: "The request may have gone through. Check your Higgsfield library before trying again.", canRetry: false };
    default:
      return { title: "Higgsfield did not answer", body: "A connection or service problem interrupted the request." + said, canRetry: true };
  }
}
