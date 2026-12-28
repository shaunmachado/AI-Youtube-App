// The money path. Turns planned shots into Higgsfield requests, gets live quotes for them, and
// (only when the viewer has pressed Greenlight) submits them and tracks the jobs.
//
// An "item" is one generation: { key, label, params, credits }. The key says where its result
// belongs in the project:
//   still:<shotId>  clip:<shotId>  thumb:<thumbId>  take:<takeId>  music
// A finished generation is stored as an "asset":
//   { jobId, status, url, file, error, credits, model, at, approved }

import { getState, getProject, updateProject, addLedger, patchLedger, updateSettings } from "./store.js";
import { IMAGE_TIERS, VIDEO_TIERS, TREATMENTS, AUDIO, clipSeconds, priceKey } from "./pricing.js";
import * as higgs from "./higgs.js";
import { spokenText } from "./format.js";

const AMBIGUOUS = new Set(["server_unavailable", "upstream_error", "response_too_large", "cancelled"]);

// ---- building requests ------------------------------------------------------

const withStyle = (prompt, channel) => [String(prompt || "").trim(), channel && channel.style ? "Style: " + channel.style.trim() : ""].filter(Boolean).join("\n");

export function stillItems(project, shots, tierKey) {
  const { settings, channel } = getState();
  return shots.map((shot) => {
    const key = tierKey || shot.stillTier || settings.stillTier;
    const tier = IMAGE_TIERS[key] || IMAGE_TIERS.standard;
    const params = { model: tier.model, prompt: withStyle(shot.imagePrompt || shot.visual, channel), aspect_ratio: project.aspect, use_case: shot.useCase || "film_story", ...tier.params };
    const refs = (project.refs || []).filter((ref) => ref && ref.jobId).slice(0, 4);
    if (refs.length && tier.model !== "z_image") params.medias = refs.map((ref) => ({ role: "image_references", value: ref.jobId }));
    return { key: "still:" + shot.id, label: "Shot " + shot.n + " still", params, tier: key, priceKey: priceKey("img", key, project.aspect) };
  });
}

export function clipItems(project, shots) {
  return shots.filter((shot) => TREATMENTS[shot.treatment] && TREATMENTS[shot.treatment].video).map((shot) => {
    const key = TREATMENTS[shot.treatment].video;
    const tier = VIDEO_TIERS[key];
    const params = { model: tier.model, prompt: String(shot.motionPrompt || shot.visual || "").trim(), duration: clipSeconds(key, shot.clipSec), aspect_ratio: project.aspect, ...tier.params };
    if (shot.still && shot.still.jobId && shot.still.status === "completed") {
      params.medias = [{ role: "start_image", value: shot.still.jobId }];
      if (tier.seedance) params.mode = "omni_reference";
    }
    return { key: "clip:" + shot.id, label: "Shot " + shot.n + " " + tier.label.toLowerCase(), params, tier: key, priceKey: priceKey("vid", key, project.aspect), seconds: params.duration };
  });
}

export function thumbItems(project, thumbs) {
  const { channel } = getState();
  return thumbs.map((thumb) => ({
    key: "thumb:" + thumb.id, label: "Thumbnail", tier: "standard", priceKey: priceKey("img", "thumb", "16:9"),
    params: { model: "auto", prompt: withStyle(thumb.prompt, channel), aspect_ratio: "16:9", use_case: "ads_social", resolution: "2k" },
  }));
}

/** Narration is sent in pieces of about 900 characters so one bad take is cheap to redo. */
export function narrationChunks(script, max = 900) {
  const sentences = spokenText(script).replace(/\[C\d+\]/g, "").replace(/\s+/g, " ").match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) || [];
  const chunks = [];
  let current = "";
  for (const sentence of sentences) {
    const text = sentence.trim();
    if (!text) continue;
    if (current && (current + " " + text).length > max) { chunks.push(current); current = text; }
    else current = current ? current + " " + text : text;
  }
  if (current) chunks.push(current);
  return chunks;
}
export function voiceItems(takes, voice) {
  return takes.map((take) => ({
    key: "take:" + take.id, label: "Narration part " + take.n, tier: "voice",
    params: { model: AUDIO.voice.model, prompt: take.text, voice_id: voice.id, voice_type: voice.type || "preset" },
  }));
}
export function musicItem(prompt, seconds) {
  return { key: "music", label: "Music bed", tier: "music", params: { model: AUDIO.music.model, prompt: String(prompt || "").trim(), duration: Math.round(Math.min(300, Math.max(15, seconds))) } };
}

// ---- quoting (free) ---------------------------------------------------------

const kindOf = (item) => (item.key.startsWith("clip:") ? "video" : item.key.startsWith("take:") || item.key === "music" ? "audio" : "image");

/** Adds a live `credits` figure to every item. Identical requests share one quote. */
export async function quoteItems(items, { signal } = {}) {
  const groups = new Map();
  for (const item of items) {
    const { prompt, medias, ...shape } = item.params;
    // Audio is priced by the length of the text, so each piece gets its own quote.
    const signature = kindOf(item) === "audio" ? item.key : JSON.stringify([kindOf(item), shape, medias ? medias.map((m) => m.role) : []]);
    if (!groups.has(signature)) groups.set(signature, []);
    groups.get(signature).push(item);
  }
  const prices = {};
  for (const group of groups.values()) {
    const first = group[0];
    const answer = await higgs.quote(kindOf(first), first.params, { signal });
    for (const item of group) { item.credits = answer.credits; item.model = answer.model; }
    if (first.priceKey) {
      const per = first.seconds ? (answer.credits / first.seconds) * 5 : answer.credits;
      prices[first.priceKey] = { credits: per, at: Date.now() };
    }
  }
  if (Object.keys(prices).length) updateSettings((settings) => ({ prices: { ...settings.prices, ...prices } }));
  return { items, total: items.reduce((sum, item) => sum + (item.credits || 0), 0) };
}

// ---- where results live -----------------------------------------------------

function slotFor(draft, key) {
  const [kind, id] = key.split(":");
  if (kind === "still" || kind === "clip") {
    const shot = draft.shots.list.find((s) => s.id === id);
    return shot ? { get: () => shot[kind], set: (value) => { shot[kind] = value; } } : null;
  }
  if (kind === "thumb") {
    const thumb = draft.pack.thumbs.find((t) => t.id === id);
    return thumb ? { get: () => thumb.asset, set: (value) => { thumb.asset = value; } } : null;
  }
  if (kind === "take") {
    const take = draft.audio.takes.find((t) => t.id === id);
    return take ? { get: () => take.asset, set: (value) => { take.asset = value; } } : null;
  }
  if (kind === "music") return { get: () => draft.audio.music && draft.audio.music.asset, set: (value) => { draft.audio.music = { ...(draft.audio.music || {}), asset: value }; } };
  return null;
}
export function applyAsset(projectId, key, patch, { replace = false } = {}) {
  updateProject(projectId, (draft) => {
    const slot = slotFor(draft, key);
    if (slot) slot.set(replace ? patch : { ...(slot.get() || {}), ...patch });
  });
}
/** Every asset slot of a project that still has a job running: [{ key, jobId }]. */
export function pendingAssets(project) {
  const out = [];
  const add = (key, asset) => { if (asset && asset.jobId && !higgs.isTerminal(asset.status)) out.push({ key, jobId: asset.jobId }); };
  for (const shot of project.shots.list) { add("still:" + shot.id, shot.still); add("clip:" + shot.id, shot.clip); }
  for (const thumb of project.pack.thumbs) add("thumb:" + thumb.id, thumb.asset);
  for (const take of project.audio.takes) add("take:" + take.id, take.asset);
  if (project.audio.music) add("music", project.audio.music.asset);
  return out;
}
const fromJob = (job) => ({
  status: job.status,
  ...(job.result_url ? { url: String(job.result_url) } : {}),
  ...(job.file_name ? { file: String(job.file_name) } : {}),
  ...(job.error ? { error: String(typeof job.error === "string" ? job.error : JSON.stringify(job.error)).slice(0, 300) } : {}),
});

// ---- spending ---------------------------------------------------------------

/**
 * Submits quoted items and follows them to the end. SPENDS CREDITS: call only from a Greenlight
 * confirmation. `task` is the { signal, note } pair runTask hands to its function.
 * Returns { started, failed, charged }.
 */
export async function runBatch({ projectId, what, items, task, useUnlim }) {
  const signal = task && task.signal;
  const say = (text) => task && task.note && task.note(text);
  const total = items.reduce((sum, item) => sum + (item.credits || 0), 0);

  say("Checking your balance");
  const before = (await higgs.refreshBalance({ signal })).credits;
  if (before != null && total > before && !useUnlim) {
    throw { code: "insufficient", message: "This batch needs about " + total.toFixed(1) + " credits and your balance is " + before.toFixed(1) + ".", source: "higgsfield" };
  }

  const jobs = [];
  const keyByJob = new Map();
  let startedCredits = 0;
  let failed = 0;
  for (let offset = 0; offset < items.length; offset += 12) {
    const chunk = items.slice(offset, offset + 12);
    say("Submitting " + Math.min(offset + chunk.length, items.length) + " of " + items.length);
    const kind = kindOf(chunk[0]);
    let result;
    try {
      result = await higgs.submit(kind, chunk.map((item, n) => ({ index: offset + n, params: item.params })), { signal, useUnlim });
    } catch (error) {
      if (jobs.length) logSpend(projectId, what, startedCredits, jobs.length, before);
      if (AMBIGUOUS.has(error.code)) throw { ...error, code: "unknown_outcome" };
      throw error;
    }
    const started = new Set();
    for (const job of result.jobs) {
      const item = items[job.index];
      if (!item) continue;
      started.add(job.index);
      jobs.push(job);
      keyByJob.set(job.job_id, item.key);
      startedCredits += item.credits || 0;
      applyAsset(projectId, item.key, { jobId: job.job_id, status: "pending", credits: item.credits || 0, model: item.model || item.params.model, at: Date.now(), approved: false, url: "", file: "", error: "" }, { replace: true });
    }
    chunk.forEach((item, n) => {
      if (started.has(offset + n)) return;
      failed++;
      applyAsset(projectId, item.key, { status: "failed", error: "Higgsfield did not accept this request.", at: Date.now() });
    });
  }
  const ledgerId = logSpend(projectId, what, startedCredits, jobs.length, before);

  say("Generating " + jobs.length + (jobs.length === 1 ? " item" : " items"));
  let last = jobs;
  try {
    last = await higgs.waitForJobs(jobs, {
      signal,
      onUpdate: (list) => {
        const done = list.filter((job) => higgs.isTerminal(job.status)).length;
        say("Generating: " + done + " of " + list.length + " finished");
        for (const job of list) if (higgs.isTerminal(job.status)) applyAsset(projectId, keyByJob.get(job.job_id), fromJob(job));
      },
    });
  } finally {
    // Whatever happened to the wait, the jobs were submitted: read the balance to see the real charge.
    try {
      const after = (await higgs.refreshBalance()).credits;
      if (before != null && after != null) patchLedger(ledgerId, { charged: Math.max(0, before - after) });
    } catch { /* the estimate stays in the ledger */ }
  }
  failed += last.filter((job) => higgs.isTerminal(job.status) && job.status !== "completed").length;
  return { started: jobs.length, failed, quoted: startedCredits };
}

function logSpend(projectId, what, credits, jobs, before) {
  return addLedger({ projectId, what, credits, jobs, before });
}

/** Re-checks jobs left running by an earlier visit or a stopped wait. Free. */
export async function refreshPending(projectId, { signal } = {}) {
  const project = getProject(projectId);
  if (!project) return 0;
  const pending = pendingAssets(project);
  if (!pending.length) return 0;
  const keyByJob = new Map(pending.map((p) => [p.jobId, p.key]));
  const jobs = await higgs.snapshotJobs(pending.map((p, index) => ({ index, job_id: p.jobId })), { signal });
  for (const job of jobs) if (keyByJob.has(job.job_id)) applyAsset(projectId, keyByJob.get(job.job_id), fromJob(job));
  return jobs.filter((job) => higgs.isTerminal(job.status)).length;
}
