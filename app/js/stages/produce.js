// 05 Produce. The only stage that spends Higgsfield credits on pictures, clips and sound.
//
// Every batch goes the same way, cheapest work first:
//   1. build the requests from the shot list            (free, on this page)
//   2. ask Higgsfield for a live quote                  (free)
//   3. show the Greenlight dialog with that quote       (nothing submitted yet)
//   4. submit only when the viewer presses Greenlight   (credits are spent here)
// Nothing in this file submits without step 3 resolving true, and nothing retries a submit on
// its own: if a submit ends in doubt the viewer is told to check Higgsfield first.

import { html, useState, useEffect, useRef } from "../vendor/preact-htm.js";
import { useStore, useTask, runTask, clearTaskError, getState, getProject, updateProject, updateSettings, openProject, openDialog, confirmAction, toast, spentOn } from "../lib/store.js";
import { refreshBalance, listVoices, higgsErrorCopy } from "../lib/higgs.js";
import { stillItems, clipItems, narrationChunks, voiceItems, musicItem, quoteItems, runBatch, refreshPending, pendingAssets } from "../lib/production.js";
import { IMAGE_TIERS, VIDEO_TIERS, planCost, stillPrice, clipPrice, clipSeconds, narrationCredits, musicCredits, priceKey } from "../lib/pricing.js";
import { uid, clamp, sum, fmtCredits, fmtClock, timeAgo, toCsv, wordCount, spokenText, scriptSections } from "../lib/format.js";
import { Icon, Button, IconButton, Field, TextInput, TextArea, Select, Segmented, Check, Card, Tag, Lamp, Credits, Stat, Thinking, TaskError, CopyButton, DownloadButton, SpeakButton, SourceLink, AssetLine, Gallery } from "../ui/kit.js";
import { StageHead, NextStage, useHiggsState, greenlight, Needs } from "../ui/parts.js";
import { setMemo, getMemo, useMemoValue, pad2, treatmentOf, assetLive, assetDone, assetFailed, assetMissing } from "./shots.js";

// ---- keys and small helpers ----------------------------------------------------------------

const quoteKey = (pid, kind) => "produce:" + pid + ":quote:" + kind;
const batchKey = (pid, kind) => "produce:" + pid + ":batch:" + kind;
const checkKey = (pid) => "produce:" + pid + ":check";
const VOICES = "produce:voices";
const QUOTE_TTL = 10 * 60000;

const plural = (n, one, many) => n + " " + (n === 1 ? one : many || one + "s");
const words = (value) => String(value || "").trim();
const signature = (items) => JSON.stringify(items.map((item) => [item.key, item.params]));
const anyBatchRunning = () => { const tasks = getState().tasks; return Object.keys(tasks).some((key) => key.includes(":batch:") && tasks[key].running); };
const onProduce = (pid) => { const route = getState().route; return route.view === "project" && route.projectId === pid && route.stage === "produce"; };
const slug = (title) => (String(title || "video").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "video");
const cleanSpoken = (text) => spokenText(text).replace(/[ \t]+/g, " ").replace(/ +([.,;:!?])/g, "$1").replace(/\n{3,}/g, "\n\n").trim();
const fingerprint = (text) => { let h = 5381; for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0; return text.length + ":" + h; };

function assetAt(project, key) {
  const [kind, id] = key.split(":");
  if (kind === "still" || kind === "clip") { const shot = project.shots.list.find((s) => s.id === id); return shot ? shot[kind] : null; }
  if (kind === "take") { const take = project.audio.takes.find((t) => t.id === id); return take ? take.asset : null; }
  if (kind === "music") return project.audio.music ? project.audio.music.asset : null;
  return null;
}

// ---- the money path --------------------------------------------------------------------------

/** The quote on file for exactly these requests, if it is recent. */
function liveQuote(pid, kind, items) {
  const quote = getMemo(quoteKey(pid, kind));
  return quote && items.length && quote.signature === signature(items) && Date.now() - quote.at < QUOTE_TTL ? quote : null;
}

/** Asks Higgsfield what these requests would cost. Free; submits nothing. */
async function getQuote(pid, kind, build) {
  const draft = build();
  if (!draft.length) return null;
  const mark = signature(draft);
  const quoted = await runTask(quoteKey(pid, kind), "Getting a live quote", ({ signal }) => quoteItems(draft, { signal }));
  if (!quoted) return null;
  const quote = { signature: mark, items: quoted.items, total: quoted.total, at: Date.now() };
  setMemo(quoteKey(pid, kind), quote);
  return quote;
}

/** Quote (if needed), then the Greenlight dialog, then the batch. The dialog is the only way in. */
async function greenlightFlow({ pid, kind, build, title, what, doing, note }) {
  if (anyBatchRunning()) return;
  const draft = build();
  if (!draft.length) return;
  const quote = liveQuote(pid, kind, draft) || (await getQuote(pid, kind, build));
  if (!quote) return;
  // The quote can arrive after the viewer has moved on. It is kept; the dialog only opens here.
  if (!onProduce(pid) || getState().dialog) return;
  const yes = await greenlight({ projectId: pid, title, items: quote.items, note });
  if (yes !== true) return;
  if (anyBatchRunning()) { toast("Another batch started in the meantime. Try again when it has finished.", "hold"); return; }
  setMemo(quoteKey(pid, kind), null);
  await submitBatch({ pid, kind, what, doing, items: quote.items });
}

/** Runs one greenlit batch under its task and says how it ended. Called only after Greenlight. */
async function submitBatch({ pid, kind, what, doing, items, useUnlim }) {
  const key = batchKey(pid, kind);
  const startedAt = Date.now();
  setMemo("ask:" + key, null);
  setMemo("last:" + key, null);
  const result = await runTask(key, doing || "Making " + what, async (task) => {
    try { return await runBatch({ projectId: pid, what, items, task, useUnlim }); }
    catch (error) {
      // Higgsfield wants to know which balance pays. Keep the batch so the answer can resume it.
      if (error && error.code === "unlim_choice") setMemo("ask:" + key, { items, what, doing, startedAt, said: choiceWords(error.choice) });
      throw error;
    }
  });
  const project = getProject(pid);
  if (!project) return;
  const mine = items.map((item) => assetAt(project, item.key)).filter((asset) => asset && (asset.at || 0) >= startedAt);
  const ready = mine.filter(assetDone).length;
  const failed = mine.filter(assetFailed).length;
  const live = mine.filter(assetLive).length;
  const failedTask = !!(getState().tasks[key] || {}).error;
  if (result) {
    setMemo("last:" + key, { ready, failed, live, total: items.length });
    toast(what + ": " + ready + " of " + items.length + " ready." + (failed ? " " + failed + " failed. Higgsfield normally refunds those." : "") + (live ? " " + live + " still generating." : ""), failed || live ? "hold" : "go");
  } else if (!failedTask && live) {
    setMemo("last:" + key, { ready, failed, live, total: items.length, stopped: true });
    toast("Stopped waiting. " + (live === 1 ? "1 item keeps" : live + " items keep") + " generating on Higgsfield.", "hold");
  }
}

function choiceWords(choice) {
  if (typeof choice === "string") return choice.slice(0, 400);
  if (choice && typeof choice === "object") {
    for (const field of ["message", "question", "text", "description", "prompt", "title"]) {
      if (typeof choice[field] === "string" && choice[field].trim()) return choice[field].trim().slice(0, 400);
    }
  }
  return "";
}

/** The viewer's answer to "unlimited allowance or credits?". Resumes only what has not started. */
function answerUnlim(pid, kind, useUnlim) {
  const key = batchKey(pid, kind);
  const asked = getMemo("ask:" + key);
  if (!asked || anyBatchRunning()) return;
  const project = getProject(pid);
  const rest = asked.items.filter((item) => { const asset = project && assetAt(project, item.key); return !(asset && asset.jobId && (asset.at || 0) >= asked.startedAt); });
  setMemo("ask:" + key, null);
  clearTaskError(key);
  if (rest.length) submitBatch({ pid, kind, what: asked.what, doing: asked.doing, items: rest, useUnlim });
}

async function checkJobs(pid, { quiet = false } = {}) {
  const result = await runTask(checkKey(pid), "Checking running jobs", async ({ signal }) => ({ finished: await refreshPending(pid, { signal }) }));
  if (!result) return;
  const project = getProject(pid);
  const left = project ? pendingAssets(project).length : 0;
  if (result.finished) toast(plural(result.finished, "job") + " finished." + (left ? " " + left + " still generating." : ""));
  else if (!quiet) toast(left ? "Still generating. Check again in a minute." : "Nothing is running.", left ? "hold" : "go");
}

// ---- the stage -------------------------------------------------------------------------------

export function ProduceStage({ project }) {
  const pid = project.id;
  const settings = useStore((s) => s.settings);
  const higgs = useStore((s) => s.higgs);
  const mcpCap = useStore((s) => s.caps.mcp);
  const ledger = useStore((s) => s.ledger);
  const link = useHiggsState();
  const balance = useTask("higgs:balance");
  const check = useTask(checkKey(pid));
  const busy = useStore((s) => Object.keys(s.tasks).some((key) => key.includes(":batch:") && s.tasks[key].running));
  const arrived = useRef(false);

  const checkConnection = () => balance.run("Checking Higgsfield", ({ signal }) => refreshBalance({ signal }));

  // On arrival: refresh a balance that is already connected (free) and collect anything left
  // generating by an earlier visit. The very first Higgsfield call waits for a click, because
  // Claude asks the viewer to allow the connector then and that should never appear unprompted.
  useEffect(() => {
    if (arrived.current || mcpCap !== "on") return;
    arrived.current = true;
    (async () => {
      const now = getState().higgs;
      if (now.status !== "on") return;
      if (Date.now() - now.checkedAt > 120000) await runTask("higgs:balance", "Checking Higgsfield", ({ signal }) => refreshBalance({ signal }));
      const current = getProject(pid);
      if (current && getState().higgs.status === "on" && pendingAssets(current).length && !anyBatchRunning()) checkJobs(pid, { quiet: true });
    })();
  }, [mcpCap]);

  const list = project.shots.list;
  const pending = pendingAssets(project);
  const plan = planCost(list, settings, project.aspect);
  const spent = spentOn(pid, ledger);
  const stillShots = list.filter((shot) => treatmentOf(shot).still);
  const clipShots = list.filter((shot) => treatmentOf(shot).video);
  const approved = stillShots.filter((shot) => assetDone(shot.still) && shot.still.approved).length;
  const clipsDone = clipShots.filter((shot) => assetDone(shot.clip)).length;
  const gate = {
    connected: link === "on",
    busy,
    reason: link === "off" ? "Higgsfield is not connected. See Connection above." : link !== "on" ? "Check the Higgsfield connection above first." : busy ? "A batch is running. One at a time keeps the ledger exact." : "",
  };
  // Ready to hand on: every still shot has an approved still and every clip shot has its clip.
  const makeable = list.filter((shot) => treatmentOf(shot).still);
  const allMade = makeable.length > 0 && makeable.every((shot) => (treatmentOf(shot).video ? assetDone(shot.clip) : assetDone(shot.still) && shot.still.approved));

  return html`<div class="page wide">
    <${StageHead} stage="produce" project=${project} actions=${html`
      <${Button} icon="refresh" busy=${check.running} disabled=${!gate.connected || !pending.length} title=${pending.length ? "Ask Higgsfield how the running jobs are doing. Free." : "Nothing is generating right now."} onClick=${() => checkJobs(pid)}>Check running jobs<//>`} />

    <div class="statrow">
      <${Stat} k="Higgsfield balance" v=${higgs.credits != null ? fmtCredits(higgs.credits) : "–"} s=${higgs.checkedAt ? "checked " + timeAgo(higgs.checkedAt) : "not checked yet"} />
      <${Stat} k="Spent on this video" v=${fmtCredits(spent)} s=${"of a " + fmtCredits(project.budget) + " credit budget"} />
      <${Stat} k="Stills approved" v=${approved + " / " + stillShots.length} s=${stillShots.length ? "look, then approve the keepers" : "no stills planned"} />
      <${Stat} k="Clips made" v=${clipsDone + " / " + clipShots.length} s=${clipShots.length ? "only approved stills are animated" : "no clips planned"} />
      <${Stat} k="Left to make" v=${"~" + fmtCredits(Math.max(0, plan.total - plan.done))} s="at planning prices" />
    </div>

    ${list.length === 0 && html`<${Needs} action=${html`<${Button} size="small" onClick=${() => openProject(pid, "shots")}>Go to Shots<//>`}>
      <b>There are no shots to make yet.</b> Plan them in Shots first. Voice and music below do not need a shot list.<//>`}

    ${pending.length > 0 && !busy && html`<div class="note hold" role="status"><div class="spread">
      <span><b>${pending.length === 1 ? "1 item is" : pending.length + " items are"} still generating on Higgsfield.</b> Jobs keep running, and stay charged, whether or not this page is open or waiting. Checking on them is free.</span>
      <${Button} size="small" icon="refresh" busy=${check.running} disabled=${!gate.connected} onClick=${() => checkJobs(pid)}>Check running jobs<//>
    </div></div>`}
    <${Thinking} task=${check} />
    <${TaskError} task=${check} onRetry=${() => checkJobs(pid)} />

    <${ConnectionCard} link=${link} higgs=${higgs} balance=${balance} onCheck=${checkConnection} />
    ${stillShots.length > 0 && html`<${StillsCard} project=${project} settings=${settings} gate=${gate} />`}
    ${clipShots.length > 0 && html`<${MotionCard} project=${project} settings=${settings} gate=${gate} />`}
    <${VoiceCard} project=${project} settings=${settings} gate=${gate} />
    <${MusicCard} project=${project} gate=${gate} />
    <${ReviewCard} project=${project} busy=${busy} pending=${pending.length} canCheck=${gate.connected} />

    <${NextStage} project=${project} from="produce" ready=${allMade} hint=${allMade ? "Every planned still is approved and every planned clip is made." : "You can package the video while shots are still being made."} />
  </div>`;
}

const Step = ({ n, children }) => html`<span class="mk-step">${n}</span>${children}`;

// ---- 1 connection ------------------------------------------------------------------------------

function ConnectionCard({ link, higgs, balance, onCheck }) {
  const copy = link === "off" ? higgsErrorCopy(higgs.error || { code: "unavailable" }) : null;
  const canCheck = !copy || copy.canRetry;
  return html`<${Card} title=${html`<${Step} n="1">Connection<//>`} actions=${link === "on" ? html`<${Tag} kind="go">Connected<//>` : link === "off" ? html`<${Tag} kind="cut">Not connected<//>` : html`<${Tag}>Not checked<//>`}>
    ${link === "on" && html`<div class="mk-conn">
      <span><${Lamp} state="go" />Higgsfield is connected through your own connector in Claude${higgs.plan ? ", on the " + higgs.plan + " plan" : ""}.
        ${higgs.credits != null ? html` You have <${Credits} n=${higgs.credits} />.` : " It did not report a balance."}
        <span class="faint"> Checked ${timeAgo(higgs.checkedAt) || "just now"}. Checking is free.</span></span>
      <${Button} size="small" icon="refresh" busy=${balance.running} onClick=${onCheck}>Check again<//>
    </div>`}
    ${link === "unknown" && !balance.running && html`<div class="mk-conn">
      <span><${Lamp} />Not checked in this visit. Checking reads your balance, spends nothing, and may ask you to allow this page to use your Higgsfield connector.</span>
      <${Button} kind="go" size="small" icon="refresh" onClick=${onCheck}>Check connection<//>
    </div>`}
    ${copy && html`<div class="note cut" role="alert">
      <div class="spread"><b>${copy.title}</b>${canCheck && html`<${Button} size="small" icon="refresh" busy=${balance.running} onClick=${onCheck}>Check connection<//>`}</div>
      <div>${copy.body}</div>
      <div class="muted">Everything below stays visible so you can plan, but quotes and generation are switched off until Higgsfield answers.</div>
    </div>`}
    <${Thinking} task=${balance} />
    ${link !== "off" && html`<${TaskError} task=${balance} onRetry=${onCheck} />`}
  <//>`;
}

// ---- shared batch pieces ----------------------------------------------------------------------

const ApproveToggle = ({ on, what, onChange }) => html`<button type="button" class=${"btn small " + (on ? "approved" : "go")} aria-pressed=${String(!!on)}
  title=${on ? "Approved. Press again to take the approval back." : "Mark this " + what + " as the keeper."} onClick=${() => onChange(!on)}>
  <${Icon} name="check" />${on ? "Approved" : "Approve"}</button>`;

/** Running strips and errors for one kind of batch. Renders nothing when all is quiet. */
function BatchStatus({ pid, kind, onQuote, onGo }) {
  const quoteTask = useTask(quoteKey(pid, kind));
  const batchTask = useTask(batchKey(pid, kind));
  const last = useMemoValue("last:" + batchKey(pid, kind));
  const showLast = !!last && !batchTask.running && !batchTask.error && (last.failed > 0 || last.stopped);
  if (!quoteTask.running && !quoteTask.error && !batchTask.running && !batchTask.error && !showLast) return null;
  return html`<div class="mk-pad">
    <${Thinking} task=${quoteTask} />
    <${TaskError} task=${quoteTask} onRetry=${onQuote} />
    <${Thinking} task=${batchTask} />
    ${batchTask.running && html`<p class="faint">Stop only stops waiting on this page. Anything already submitted keeps generating on Higgsfield and is still charged.</p>`}
    <${BatchError} pid=${pid} kind=${kind} onRetry=${onGo} />
    ${showLast && html`<div class="note hold" role="status">
      <div class="spread"><b>${last.stopped ? "You stopped waiting" : plural(last.failed, "item") + " of " + last.total + " failed in the last batch"}</b><${IconButton} icon="x" label="Dismiss" onClick=${() => setMemo("last:" + batchKey(pid, kind), null)} /></div>
      ${last.stopped && html`<div>${last.live === 1 ? "1 item keeps" : last.live + " items keep"} generating on Higgsfield and ${last.live === 1 ? "is" : "are"} still charged. Check running jobs collects ${last.live === 1 ? "it" : "them"} when ${last.live === 1 ? "it is" : "they are"} done.</div>`}
      ${last.failed > 0 && html`<div>Higgsfield normally refunds failed or blocked generations, and Credits shows what your balance really dropped by. The reason is on each failed row: reword the prompt before trying again, because the same words usually fail the same way.</div>`}
    </div>`}
  </div>`;
}

/** What a failed batch means and what to do next. Never offers a blind resubmit. */
function BatchError({ pid, kind, onRetry }) {
  const key = batchKey(pid, kind);
  const task = useTask(key);
  const asked = useMemoValue("ask:" + key);
  const project = useStore((s) => s.projects[pid]);
  const error = task.error;
  if (task.running || !error) return null;
  const dismiss = () => { setMemo("ask:" + key, null); task.clearError(); };

  if (error.code === "unlim_choice" && asked) {
    const started = project ? asked.items.filter((item) => { const asset = assetAt(project, item.key); return asset && asset.jobId && (asset.at || 0) >= asked.startedAt; }).length : 0;
    const rest = asked.items.length - started;
    return html`<div class="note hold" role="alert">
      <b>Higgsfield asks which balance should pay</b>
      <div>${(started ? plural(started, "item") + " had already been submitted when it asked; the choice applies to the remaining " + rest + "." : "Nothing has been submitted yet.")
        + " Your plan may include an unlimited allowance that covers " + (rest === 1 ? "this item" : "these " + rest + " items") + ". Using it spends no credits. Paying with credits uses your balance as quoted."}</div>
      ${asked.said && html`<div class="muted">Higgsfield says: ${asked.said}</div>`}
      <div class="row">
        <${Button} size="small" kind="go" onClick=${() => answerUnlim(pid, kind, true)}>Use the unlimited allowance<//>
        <${Button} size="small" onClick=${() => answerUnlim(pid, kind, false)}>Pay with credits<//>
        <${Button} size="small" kind="ghost" onClick=${dismiss}>Cancel this batch<//>
      </div>
    </div>`;
  }
  if (error.code === "insufficient") {
    return html`<div class="note cut" role="alert">
      <div class="spread"><b>Not enough credits for this batch</b><${IconButton} icon="x" label="Dismiss" onClick=${dismiss} /></div>
      <div>${error.message || "Your balance does not cover it."} Nothing was submitted and nothing was charged.</div>
      <div>Untick some items or choose a cheaper tier and get a new quote, or top up in Higgsfield and check the connection again.</div>
    </div>`;
  }
  if (error.code === "unknown_outcome" || error.code === "response_too_large") {
    return html`<div class="note cut" role="alert">
      <div class="spread"><b>The connection dropped while submitting</b><${IconButton} icon="x" label="Dismiss" onClick=${dismiss} /></div>
      <div>Higgsfield may or may not have started this batch, so it was not sent again. Look in your Higgsfield library before doing anything else.</div>
      <div><b>If the new items are there,</b> they were charged: collect them in Higgsfield and do not greenlight this batch again. <b>If they are not there,</b> nothing was charged: get a new quote and greenlight again.</div>
      <div><${SourceLink} url="https://higgsfield.ai" title="Open Higgsfield" /></div>
    </div>`;
  }
  return html`<${TaskError} task=${task} onRetry=${onRetry} />`;
}

/** The foot of a batch card: what is selected, its price, a free quote and the way to the Greenlight dialog. */
function BatchBar({ pid, kind, items, estimate, gate, summary, goLabel, blockedBy, onQuote, onGo }) {
  const quoteTask = useTask(quoteKey(pid, kind));
  const batchTask = useTask(batchKey(pid, kind));
  useMemoValue(quoteKey(pid, kind)); // re-render when a quote arrives
  const count = items.length;
  const live = liveQuote(pid, kind, items);
  const reason = count ? blockedBy || gate.reason : blockedBy || "";
  const blocked = !count || !!(blockedBy || gate.reason) || quoteTask.running || batchTask.running;
  return html`<div class="batchbar">
    <div class="batch-what">
      <div>${summary}</div>
      ${count > 0 && html`<div class="muted">${live
        ? html`Live quote from Higgsfield: <${Credits} n=${live.total} /><${Tag} kind="go">live<//>`
        : html`<${Credits} n=${estimate} approx /> at planning prices. A live quote is free.`}</div>`}
      ${reason && html`<div class="faint">${reason}</div>`}
    </div>
    <div class="row">
      ${!live && html`<${Button} icon="refresh" disabled=${blocked} onClick=${onQuote}>Get quote<//>`}
      <${Button} kind="go" icon="bolt" disabled=${blocked} title="Opens the Greenlight dialog with a live quote. Nothing is submitted until you confirm there." onClick=${onGo}>${goLabel}<//>
    </div>
  </div>`;
}

/** Asks for an optional prompt edit before one item is made again. Resolves { prompt, tier } or false. */
function askRedo({ title, label, prompt, choice, lastError, note }) {
  return new Promise((resolve) => openDialog({
    type: "custom", title, resolve,
    render: (done) => html`<${RedoForm} label=${label} prompt=${prompt} choice=${choice} lastError=${lastError} note=${note} done=${done} />`,
  }));
}
/** choice (optional): { label, value, options: [{ value, label, hint }] }, for example the still quality. */
function RedoForm({ label, prompt, choice, lastError, note, done }) {
  const [text, setText] = useState(prompt || "");
  const [pick, setPick] = useState(choice ? choice.value : "");
  const picked = choice ? choice.options.find((option) => option.value === pick) : null;
  return html`<div class="stack">
    ${lastError && html`<div class="note cut"><b>Last time:</b> ${lastError}</div>`}
    <${Field} label=${label} hint="Change the words if the last result missed. Leave them as they are to roll again.">
      <textarea class="textarea" rows="6" aria-label=${label} value=${text} onInput=${(event) => setText(event.target.value.slice(0, 1500))}></textarea>
    <//>
    ${choice && html`<${Field} label=${choice.label} hint=${picked ? picked.hint : ""}>
      <${Segmented} label=${choice.label} value=${pick} onChange=${setPick} options=${choice.options.map((option) => ({ value: option.value, label: option.label }))} />
    <//>`}
    <p class="faint">${note} You will see a live quote and the Greenlight dialog before anything is charged.</p>
    <div class="row" style=${{ justifyContent: "flex-end" }}>
      <${Button} onClick=${() => done(false)}>Cancel<//>
      <${Button} kind="go" disabled=${!text.trim()} onClick=${() => done({ prompt: text.trim(), tier: pick })}>Get quote<//>
    </div>
  </div>`;
}

const useSkip = () => {
  const [skip, setSkip] = useState(() => new Set());
  const toggle = (id) => setSkip((old) => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  return [skip, toggle];
};

// ---- 2 stills ----------------------------------------------------------------------------------

function StillsCard({ project, settings, gate }) {
  const pid = project.id;
  const [skip, toggle] = useSkip();
  const batchTask = useTask(batchKey(pid, "stills"));
  const shots = project.shots.list.filter((shot) => treatmentOf(shot).still);
  const hasWords = (shot) => !!words(shot.imagePrompt || shot.visual);
  const open = shots.filter((shot) => assetMissing(shot.still) && hasWords(shot));
  const chosen = open.filter((shot) => !skip.has(shot.id));
  const ids = chosen.map((shot) => shot.id);
  const build = () => { const now = getProject(pid); return now ? stillItems(now, now.shots.list.filter((shot) => ids.includes(shot.id) && assetMissing(shot.still))) : []; };
  const items = stillItems(project, chosen);
  const estimate = sum(chosen, (shot) => stillPrice(settings, shot.stillTier || settings.stillTier, project.aspect));
  const tier = IMAGE_TIERS[settings.stillTier] ? settings.stillTier : "standard";

  const toCheck = shots.filter((shot) => assetDone(shot.still) && !shot.still.approved);
  const approved = shots.filter((shot) => assetDone(shot.still) && shot.still.approved).length;
  const failed = shots.filter((shot) => assetFailed(shot.still)).length;
  const live = shots.filter((shot) => assetLive(shot.still)).length;

  const setApproved = (shotIds, value) => updateProject(pid, (draft) => {
    for (const shot of draft.shots.list) if (shotIds.includes(shot.id) && assetDone(shot.still)) shot.still.approved = value;
  });
  const onQuote = () => getQuote(pid, "stills", build);
  const onGo = () => greenlightFlow({
    pid, kind: "stills", build, title: "Greenlight " + plural(chosen.length, "still"), what: plural(chosen.length, "still"),
    note: "Stills are the cheap part. Look at each one and approve the keepers before anything is animated: a clip starts from its still.",
  });
  const redo = async (shot) => {
    const answer = await askRedo({
      title: "Redo the still for shot " + pad2(shot.n), label: "Image prompt", prompt: shot.imagePrompt || shot.visual || "",
      choice: { label: "Still quality", value: shot.stillTier || tier, options: Object.entries(IMAGE_TIERS).map(([value, t]) => ({ value, label: t.label + " · " + fmtCredits(stillPrice(settings, value, project.aspect)), hint: t.blurb })) },
      lastError: assetFailed(shot.still) ? shot.still.error || "The last try did not come back." : "",
      note: "A new still replaces the one this shot points at, and its approval. The old file stays in your Higgsfield library.",
    });
    if (!answer) return;
    if (answer.prompt !== (shot.imagePrompt || "")) updateProject(pid, (draft) => { const s = draft.shots.list.find((x) => x.id === shot.id); if (s) s.imagePrompt = answer.prompt; });
    const one = () => { const now = getProject(pid); const s = now && now.shots.list.find((x) => x.id === shot.id); return s && !assetLive(s.still) ? stillItems(now, [s], answer.tier || undefined) : []; };
    greenlightFlow({ pid, kind: "stills", build: one, title: "Redo the still for shot " + pad2(shot.n), what: "Redo still, shot " + shot.n, doing: "Redoing the still for shot " + shot.n });
  };

  return html`<${Card} flush title=${html`<${Step} n="2">Stills<//>`} actions=${html`
    ${live > 0 && html`<${Tag}>${live} generating<//>`}
    ${failed > 0 && html`<${Tag} kind="cut">${failed} failed<//>`}
    ${toCheck.length > 0 && html`<${Tag} kind="hold">${toCheck.length} to look at<//>`}
    <${Tag} kind=${approved === shots.length ? "go" : ""}>${approved} of ${shots.length} approved<//>`}>
    <div class="mk-head">
      <div class="row">
        <span class="label">Still quality</span>
        <${Segmented} label="Still quality" value=${tier} onChange=${(stillTier) => updateSettings({ stillTier })}
          options=${Object.entries(IMAGE_TIERS).map(([value, t]) => ({ value, label: t.label + " · " + fmtCredits(stillPrice(settings, value, project.aspect)), title: t.blurb }))} />
        <span class="hint">${IMAGE_TIERS[tier].blurb}</span>
      </div>
      ${toCheck.length > 1 && html`<${Button} size="small" icon="check" onClick=${() => setApproved(toCheck.map((shot) => shot.id), true)}>Approve all ${toCheck.length} finished<//>`}
      <div class="hint wide">Open each finished still to look at it, then approve the keepers. Only approved stills can be animated, so a clip never starts from a picture you have not seen.</div>
    </div>
    <div class="mk-list">${shots.map((shot) => {
      const asset = shot.still;
      const selectable = assetMissing(asset) && hasWords(shot);
      return html`<div class=${"mk-row" + (selectable || assetDone(asset) || assetLive(asset) ? "" : " off")} key=${shot.id}>
        <span class="mk-check">${selectable && html`<input type="checkbox" aria-label=${"Make the still for shot " + shot.n} checked=${!skip.has(shot.id)} onChange=${() => toggle(shot.id)} />`}</span>
        <span class="shot-n">${pad2(shot.n)}</span>
        <span class="mk-text"><span class="line">${shot.visual || shot.line || "Shot " + shot.n}</span><span class="visual" title=${shot.imagePrompt}>${shot.imagePrompt || "No image prompt: the description above is used."}</span></span>
        <span class="mk-state">${asset ? html`<${AssetLine} asset=${asset} what="still" />` : html`<span class="faint">${hasWords(shot) ? "Not made yet" : "Nothing to make it from"}</span>`}</span>
        <span class="mk-actions">
          ${assetDone(asset) && html`<${ApproveToggle} on=${asset.approved} what="still" onChange=${(value) => setApproved([shot.id], value)} />`}
          ${assetDone(asset) && html`<${Button} size="small" icon="refresh" disabled=${batchTask.running} onClick=${() => redo(shot)}>Redo<//>`}
          ${assetFailed(asset) && html`<${Button} size="small" icon="edit" disabled=${batchTask.running} onClick=${() => redo(shot)}>Edit and retry<//>`}
          ${!asset && !hasWords(shot) && html`<${Button} size="small" onClick=${() => openProject(pid, "shots")}>Describe it in Shots<//>`}
        </span>
      </div>`;
    })}</div>
    <${BatchStatus} pid=${pid} kind="stills" onQuote=${onQuote} onGo=${onGo} />
    <${BatchBar} pid=${pid} kind="stills" items=${items} estimate=${estimate} gate=${gate} onQuote=${onQuote} onGo=${onGo}
      summary=${open.length ? html`<b>${plural(chosen.length, "still")}</b> selected of ${open.length} still to make` : live ? "Stills are generating." : "Every planned still has been made."}
      goLabel=${chosen.length ? "Greenlight " + plural(chosen.length, "still") + "…" : "Greenlight stills…"} />
  <//>`;
}

// ---- 3 motion ----------------------------------------------------------------------------------

function MotionCard({ project, settings, gate }) {
  const pid = project.id;
  const [skip, toggle] = useSkip();
  const batchTask = useTask(batchKey(pid, "motion"));
  const shots = project.shots.list.filter((shot) => treatmentOf(shot).video);
  const waitingOn = (shot) => {
    if (!words(shot.motionPrompt || shot.visual)) return "Write its motion prompt in Shots";
    if (assetLive(shot.still)) return "Its still is generating";
    if (assetFailed(shot.still)) return "Its still failed: redo the still first";
    if (!assetDone(shot.still)) return "Make its still first";
    if (!shot.still.approved) return "Approve its still first";
    return "";
  };
  const open = shots.filter((shot) => assetMissing(shot.clip) && !waitingOn(shot));
  const chosen = open.filter((shot) => !skip.has(shot.id));
  const ids = chosen.map((shot) => shot.id);

  // The biggest saving on this screen: a Hero shot can be tried on the fast model of the same
  // family for about a fifth of the price, and redone on the Hero model only if that falls short.
  const [fastFirst, setFastFirst] = useState(false);
  const fast = VIDEO_TIERS.sound;
  const isHero = (shot) => treatmentOf(shot).video === "hero";
  const onFast = (item) => ({ ...item, label: item.label + ", fast model first", tier: "sound", priceKey: priceKey("vid", "sound", project.aspect), params: { ...item.params, model: fast.model, ...fast.params } });
  const itemsFor = (now, list, useFast) => { const heroes = new Set(list.filter(isHero).map((shot) => "clip:" + shot.id)); return clipItems(now, list).map((item) => (useFast && heroes.has(item.key) ? onFast(item) : item)); };
  const heroOpen = shots.filter((shot) => isHero(shot) && assetMissing(shot.clip)).length;
  const heroPrice = clipPrice(settings, "hero", 5, project.aspect);
  const fastPrice = clipPrice(settings, "sound", 5, project.aspect);

  const build = () => { const now = getProject(pid); return now ? itemsFor(now, now.shots.list.filter((shot) => ids.includes(shot.id) && assetMissing(shot.clip) && assetDone(shot.still) && shot.still.approved), fastFirst) : []; };
  const items = itemsFor(project, chosen, fastFirst);
  const priceOf = (shot) => clipPrice(settings, fastFirst && isHero(shot) ? "sound" : treatmentOf(shot).video, shot.clipSec || 5, project.aspect);
  const estimate = sum(chosen, priceOf);

  const toCheck = shots.filter((shot) => assetDone(shot.clip) && !shot.clip.approved).length;
  const done = shots.filter((shot) => assetDone(shot.clip)).length;
  const failed = shots.filter((shot) => assetFailed(shot.clip)).length;
  const live = shots.filter((shot) => assetLive(shot.clip)).length;
  const held = shots.filter((shot) => assetMissing(shot.clip) && waitingOn(shot)).length;

  const setApproved = (shotId, value) => updateProject(pid, (draft) => { const shot = draft.shots.list.find((s) => s.id === shotId); if (shot && assetDone(shot.clip)) shot.clip.approved = value; });
  const onQuote = () => getQuote(pid, "motion", build);
  const onGo = () => greenlightFlow({
    pid, kind: "motion", build, title: "Greenlight " + plural(chosen.length, "clip"), what: plural(chosen.length, "clip"),
    note: "Each clip starts from its approved still. Clips are the expensive part, so this batch holds only the shots you ticked.",
  });
  const redo = async (shot) => {
    const answer = await askRedo({
      title: "Redo the clip for shot " + pad2(shot.n), label: "Motion prompt", prompt: shot.motionPrompt || shot.visual || "",
      choice: isHero(shot) ? { label: "Model", value: "hero", options: [
        { value: "hero", label: "Hero · about " + fmtCredits(heroPrice), hint: VIDEO_TIERS.hero.blurb },
        { value: "sound", label: "Fast · about " + fmtCredits(fastPrice), hint: "The fast model of the same family. Good for another cheap try at the idea." },
      ] } : null,
      lastError: assetFailed(shot.clip) ? shot.clip.error || "The last try did not come back." : "",
      note: "A new clip replaces the one this shot points at. The old file stays in your Higgsfield library.",
    });
    if (!answer) return;
    if (answer.prompt !== (shot.motionPrompt || "")) updateProject(pid, (draft) => { const s = draft.shots.list.find((x) => x.id === shot.id); if (s) s.motionPrompt = answer.prompt; });
    const one = () => { const now = getProject(pid); const s = now && now.shots.list.find((x) => x.id === shot.id); return s && !assetLive(s.clip) ? itemsFor(now, [s], answer.tier === "sound") : []; };
    greenlightFlow({ pid, kind: "motion", build: one, title: "Redo the clip for shot " + pad2(shot.n), what: "Redo clip, shot " + shot.n, doing: "Redoing the clip for shot " + shot.n });
  };

  return html`<${Card} flush title=${html`<${Step} n="3">Motion<//>`} actions=${html`
    ${live > 0 && html`<${Tag}>${live} generating<//>`}
    ${failed > 0 && html`<${Tag} kind="cut">${failed} failed<//>`}
    ${toCheck > 0 && html`<${Tag} kind="hold">${toCheck} to look at<//>`}
    <${Tag} kind=${done === shots.length ? "go" : ""}>${done} of ${shots.length} made<//>`}>
    ${heroOpen > 0 && html`<div class="mk-head">
      <${Check} checked=${fastFirst} onChange=${setFastFirst}><b>Try ${heroOpen === 1 ? "the Hero shot" : "the " + heroOpen + " Hero shots"} on the fast model first</b><//>
      <div class="hint wide">The fast model of the same family makes a 5 second shot for about ${fmtCredits(fastPrice)} credits instead of ${fmtCredits(heroPrice)}. Keep the result if it works. If it does not, Redo offers the Hero model, so you only pay the full price for shots that need it.</div>
    </div>`}
    <div class="mk-list">${shots.map((shot) => {
      const asset = shot.clip;
      const tierKey = fastFirst && isHero(shot) && assetMissing(asset) ? "sound" : treatmentOf(shot).video;
      const triedFast = isHero(shot) && assetDone(asset) && asset.model === fast.model;
      const why = assetMissing(asset) ? waitingOn(shot) : "";
      const selectable = assetMissing(asset) && !why;
      return html`<div class=${"mk-row" + (why ? " off" : "")} key=${shot.id}>
        <span class="mk-check">${selectable && html`<input type="checkbox" aria-label=${"Make the clip for shot " + shot.n} checked=${!skip.has(shot.id)} onChange=${() => toggle(shot.id)} />`}</span>
        <span class="shot-n">${pad2(shot.n)}</span>
        <span class="mk-text">
          <span class="line">${shot.motionPrompt || shot.visual || "Shot " + shot.n}</span>
          <span class=${"visual" + (triedFast ? " wrap" : "")}>${triedFast
            ? "Hero shot, made on the fast model. Approve it if it works, or Redo it on the Hero model for about " + fmtCredits(clipPrice(settings, "hero", shot.clipSec || 5, project.aspect)) + " credits."
            : (isHero(shot) ? "Hero" + (tierKey === "sound" ? ", fast model first" : "") : VIDEO_TIERS[tierKey].label) + " · " + clipSeconds(treatmentOf(shot).video, shot.clipSec) + " s · about " + fmtCredits(priceOf(shot)) + " credits · " + VIDEO_TIERS[tierKey].model}</span>
        </span>
        <span class="mk-state">${asset && !(assetFailed(asset) && why) ? html`<${AssetLine} asset=${asset} what="clip" />` : why ? html`<span class="row"><${Lamp} state="hold" />${why}</span>` : html`<span class="faint">Ready to animate</span>`}</span>
        <span class="mk-actions">
          ${assetDone(asset) && html`<${ApproveToggle} on=${asset.approved} what="clip" onChange=${(value) => setApproved(shot.id, value)} />`}
          ${assetDone(asset) && html`<${Button} size="small" icon="refresh" disabled=${batchTask.running} onClick=${() => redo(shot)}>Redo<//>`}
          ${assetFailed(asset) && !why && html`<${Button} size="small" icon="edit" disabled=${batchTask.running} onClick=${() => redo(shot)}>Edit and retry<//>`}
        </span>
      </div>`;
    })}</div>
    <${BatchStatus} pid=${pid} kind="motion" onQuote=${onQuote} onGo=${onGo} />
    <${BatchBar} pid=${pid} kind="motion" items=${items} estimate=${estimate} gate=${gate} onQuote=${onQuote} onGo=${onGo}
      summary=${open.length ? html`<b>${plural(chosen.length, "clip")}</b> selected of ${open.length} ready to animate${held ? ", " + held + " waiting on a still" : ""}` : held ? plural(held, "clip") + " waiting on an approved still." : live ? "Clips are generating." : "Every planned clip has been made."}
      goLabel=${chosen.length ? "Greenlight " + plural(chosen.length, "clip") + "…" : "Greenlight clips…"} />
  <//>`;
}

// ---- 4 voice -----------------------------------------------------------------------------------

function VoiceCard({ project, settings, gate }) {
  const pid = project.id;
  const audio = project.audio;
  const mode = audio.mode === "ai" ? "ai" : "own";
  const sections = scriptSections(project.script.text, settings.wpm);
  const totalSec = sum(sections, (section) => section.seconds);
  const totalWords = sum(sections, (section) => section.words);
  const narration = () => { const now = getProject(pid); return now ? scriptSections(now.script.text).map((section) => cleanSpoken(section.text)).filter(Boolean).join("\n\n") : ""; };
  const setMode = (next) => updateProject(pid, (draft) => { draft.audio.mode = next; });
  const takesDone = audio.takes.filter((take) => assetDone(take.asset)).length;

  return html`<${Card} flush title=${html`<${Step} n="4">Voice<//>`} actions=${html`
    ${mode === "ai" && audio.takes.length > 0 ? html`<${Tag} kind=${takesDone === audio.takes.length ? "go" : ""}>${takesDone} of ${audio.takes.length} parts made<//>` : html`<${Tag}>${fmtClock(totalSec)} · ${totalWords} words<//>`}`}>
    <div class="mk-head">
      <${Segmented} label="How the narration is made" value=${mode} onChange=${setMode} options=${[{ value: "own", label: "I will record it myself" }, { value: "ai", label: "Generate narration" }]} />
      <div class="hint">${mode === "own"
        ? "Free, and the safest choice for monetisation: your own voice is the clearest sign that a person made this."
        : "About " + fmtCredits(narrationCredits(totalWords)) + " credits for this script. It is made in parts so one bad read is cheap to redo."}</div>
    </div>
    ${sections.length === 0
      ? html`<div class="mk-pad"><${Needs} action=${html`<${Button} size="small" onClick=${() => openProject(pid, "script")}>Go to Script<//>`}>There is no script to read yet.<//></div>`
      : mode === "own"
        ? html`<div class="mk-pad">
            <div class="spread">
              <span class="muted">Read it through once at speaking pace before you record. Headings, notes and source tags are left out.</span>
              <span class="row"><${SpeakButton} text=${narration} voice=${settings.ttsVoice} label="Table read" /><${CopyButton} text=${narration} label="Copy narration" /></span>
            </div>
            <div class="mk-read">${sections.map((section, index) => html`<div class="mk-read-row" key=${index}>
              <span class="at mono">${fmtClock(section.start)}</span>
              <div><div class="mk-read-title"><span>${section.title}</span><span class="mono">${Math.round(section.seconds)} s · ${section.words} words</span></div><p>${cleanSpoken(section.text)}</p></div>
            </div>`)}</div>
          </div>`
        : html`<${GeneratedVoice} project=${project} gate=${gate} />`}
  <//>`;
}

function GeneratedVoice({ project, gate }) {
  const pid = project.id;
  const audio = project.audio;
  const [skip, toggle] = useSkip();
  const voicesTask = useTask(VOICES);
  const batchTask = useTask(batchKey(pid, "voice"));
  const loaded = useMemoValue(VOICES) || [];
  const chunks = narrationChunks(project.script.text);
  const mark = fingerprint(chunks.join("\n"));
  const takes = audio.takes;
  const stale = takes.length > 0 && !!audio.takesOf && audio.takesOf !== mark;
  const voice = audio.voiceId ? { id: audio.voiceId, type: audio.voiceType || "preset" } : null;
  const options = [
    ...(audio.voiceId && !loaded.some((v) => v.id === audio.voiceId) ? [{ value: audio.voiceId, label: audio.voiceName || "Saved voice" }] : []),
    ...loaded.map((v) => ({ value: v.id, label: v.name + (v.gender ? " · " + v.gender : "") })),
  ];
  const sample = loaded.find((v) => v.id === audio.voiceId);

  const loadVoices = () => voicesTask.run("Loading voices from Higgsfield", async ({ signal }) => { setMemo(VOICES, (await listVoices({ signal })).slice(0, 80)); });
  const pickVoice = (id) => updateProject(pid, (draft) => {
    const found = (getMemo(VOICES) || []).find((v) => v.id === id);
    if (!found) return;
    draft.audio.voiceId = found.id; draft.audio.voiceName = found.name; draft.audio.voiceType = found.type;
  });
  const split = async () => {
    const made = takes.filter((take) => take.asset && take.asset.jobId).length;
    if (made) {
      const ok = await confirmAction({ title: "Split the script again?", body: plural(made, "part") + " of the narration " + (made === 1 ? "is" : "are") + " already generated. Splitting again starts a new set of parts and this studio stops tracking the old files. They stay in your Higgsfield library.", confirm: "Split again", danger: true });
      if (!ok) return;
    }
    updateProject(pid, (draft) => {
      const now = narrationChunks(draft.script.text).slice(0, 60);
      draft.audio.takes = now.map((text, index) => ({ id: uid("k"), n: index + 1, text, asset: null }));
      draft.audio.takesOf = fingerprint(narrationChunks(draft.script.text).join("\n"));
    });
  };
  const setText = (id, text) => updateProject(pid, (draft) => { const take = draft.audio.takes.find((t) => t.id === id); if (take) take.text = text.slice(0, 2000); });

  const open = takes.filter((take) => assetMissing(take.asset) && words(take.text));
  const chosen = open.filter((take) => !skip.has(take.id));
  const ids = chosen.map((take) => take.id);
  const buildFor = (wanted, redo) => () => {
    const now = getProject(pid);
    if (!now || !now.audio.voiceId) return [];
    return voiceItems(now.audio.takes.filter((take) => wanted.includes(take.id) && words(take.text) && (redo ? !assetLive(take.asset) : assetMissing(take.asset))), { id: now.audio.voiceId, type: now.audio.voiceType || "preset" });
  };
  const build = buildFor(ids, false);
  const items = voice ? voiceItems(chosen, voice) : [];
  const estimate = narrationCredits(sum(chosen, (take) => wordCount(take.text)));
  const onQuote = () => getQuote(pid, "voice", build);
  const onGo = () => greenlightFlow({
    pid, kind: "voice", build, title: "Greenlight " + plural(chosen.length, "narration part"), what: "Narration, " + plural(chosen.length, "part"), doing: "Making " + plural(chosen.length, "narration part"),
    note: "Read by " + (audio.voiceName || "the chosen voice") + ". Each part is priced by its length.",
  });
  const redo = (take) => greenlightFlow({
    pid, kind: "voice", build: buildFor([take.id], true), title: "Redo narration part " + take.n, what: "Redo narration, part " + take.n, doing: "Redoing narration part " + take.n,
    note: "A new read replaces this part. The old file stays in your Higgsfield library.",
  });

  return html`
    <div class="mk-pad">
      <div class="row">
        ${options.length > 0 && html`<${Field} label="Voice">
          <${Select} aria-label="Voice" value=${audio.voiceId || ""} onChange=${pickVoice} options=${[...(audio.voiceId ? [] : [{ value: "", label: "Choose a voice" }]), ...options]} />
        <//>`}
        <${Button} size="small" icon="refresh" busy=${voicesTask.running} disabled=${!gate.connected} title="Reads the list of voices from Higgsfield. Free." onClick=${loadVoices}>${loaded.length ? "Reload voices" : "Load voices"}<//>
        ${sample && sample.preview && html`<${SourceLink} url=${sample.preview} title="Hear a sample" />`}
        ${takes.length > 0 && html`<${Button} size="small" onClick=${split}>Split the script again<//>`}
      </div>
      ${!gate.connected && !loaded.length && html`<p class="faint">${gate.reason}</p>`}
      <${Thinking} task=${voicesTask} />
      <${TaskError} task=${voicesTask} onRetry=${loadVoices} />
      ${stale && html`<div class="note hold"><b>The script has changed since these parts were made.</b> Split it again to pick up the new words, or edit the parts below by hand.</div>`}
      ${takes.length === 0 && html`<div class="note"><div class="spread">
        <span>The script splits into <b>${plural(chunks.length, "part")}</b> of about 900 characters, so a bad read costs a fraction of the whole to redo.</span>
        <${Button} size="small" kind="go" disabled=${!chunks.length} onClick=${split}>Split the script into parts<//>
      </div></div>`}
    </div>
    ${takes.length > 0 && html`<div class="mk-list">${takes.map((take) => {
      const asset = take.asset;
      const selectable = assetMissing(asset) && !!words(take.text);
      return html`<div class="mk-row" key=${take.id}>
        <span class="mk-check">${selectable && html`<input type="checkbox" aria-label=${"Generate narration part " + take.n} checked=${!skip.has(take.id)} onChange=${() => toggle(take.id)} />`}</span>
        <span class="shot-n">${pad2(take.n)}</span>
        <span class="mk-text"><${TextArea} kind="take-text" rows=${5} aria-label=${"Words for narration part " + take.n} value=${take.text} onCommit=${(text) => setText(take.id, text)} /></span>
        <span class="mk-state">${asset ? html`<${AssetLine} asset=${asset} what="audio" />` : html`<span class="faint">${wordCount(take.text)} words · about ${fmtCredits(narrationCredits(wordCount(take.text)))} credits</span>`}</span>
        <span class="mk-actions">${(assetDone(asset) || assetFailed(asset)) && html`<${Button} size="small" icon="refresh" disabled=${batchTask.running || !voice || !!gate.reason} onClick=${() => redo(take)}>Redo<//>`}</span>
      </div>`;
    })}</div>`}
    <${BatchStatus} pid=${pid} kind="voice" onQuote=${onQuote} onGo=${onGo} />
    ${takes.length > 0 && html`<${BatchBar} pid=${pid} kind="voice" items=${items.length ? items : chosen.map((take) => ({ key: "take:" + take.id, params: {} }))} estimate=${estimate} gate=${gate} onQuote=${onQuote} onGo=${onGo}
      blockedBy=${voice ? "" : "Choose a voice first. Load voices reads the list from Higgsfield for free."}
      summary=${open.length ? html`<b>${plural(chosen.length, "part")}</b> selected of ${open.length} still to generate` : "Every part has been generated."}
      goLabel=${chosen.length ? "Greenlight " + plural(chosen.length, "part") + "…" : "Greenlight narration…"} />`}`;
}

// ---- 5 music -----------------------------------------------------------------------------------

function MusicCard({ project, gate }) {
  const pid = project.id;
  const fallbackSec = project.format === "short" ? clamp(Math.round(project.targetSec || 45), 15, 60) : 60;
  const music = project.audio.music || { prompt: "", seconds: fallbackSec, asset: null };
  const seconds = clamp(Math.round(Number(music.seconds) || fallbackSec), 15, 300);
  const asset = music.asset || null;
  const setMusic = (patch) => updateProject(pid, (draft) => { draft.audio.music = { prompt: "", seconds: fallbackSec, asset: null, ...(draft.audio.music || {}), ...patch }; });
  const ready = !!words(music.prompt) && !assetLive(asset);
  const build = () => { const now = getProject(pid); const m = now && now.audio.music; return m && words(m.prompt) && !assetLive(m.asset) ? [musicItem(m.prompt, clamp(Math.round(Number(m.seconds) || fallbackSec), 15, 300))] : []; };
  const items = ready ? [musicItem(music.prompt, seconds)] : [];
  const again = assetDone(asset);
  const onQuote = () => getQuote(pid, "music", build);
  const onGo = () => greenlightFlow({
    pid, kind: "music", build, title: again ? "Make another music bed" : "Greenlight the music bed", what: "Music bed, " + seconds + " s", doing: "Making the music bed",
    note: again ? "A new version replaces the bed this video points at. The old file stays in your Higgsfield library." : "An instrumental bed to sit quietly under the narration.",
  });

  return html`<${Card} flush title=${html`<${Step} n="5">Music<//>`} actions=${html`<${Tag} kind=${again ? "go" : ""}>${again ? "Made" : assetLive(asset) ? "Generating" : "Optional"}<//>`}>
    <div class="mk-pad">
      <div class="music-fields">
        <${Field} label="What the bed should sound like" hint="Mood, instruments and tempo. Ask for an instrumental and name no artists or songs: sound-alikes are refused and are a copyright risk.">
          <${TextArea} rows=${2} aria-label="What the music bed should sound like" value=${music.prompt} placeholder="Curious and light instrumental, soft marimba and upright bass, about 100 bpm, no vocals" onCommit=${(prompt) => setMusic({ prompt: prompt.slice(0, 600) })} />
        <//>
        <${Field} label="Length in seconds" hint="15 to 300. A 60 second bed loops under a longer video for a fraction of the price.">
          <${TextInput} type="number" min="15" max="300" aria-label="Length of the music bed in seconds" value=${String(seconds)} onCommit=${(value) => setMusic({ seconds: clamp(Math.round(Number(value) || fallbackSec), 15, 300) })} />
        <//>
      </div>
      ${asset && html`<div class="row"><span class="label">Current bed</span><${AssetLine} asset=${asset} what="audio" /></div>`}
    </div>
    <${BatchStatus} pid=${pid} kind="music" onQuote=${onQuote} onGo=${onGo} />
    <${BatchBar} pid=${pid} kind="music" items=${items} estimate=${musicCredits(seconds)} gate=${gate} onQuote=${onQuote} onGo=${onGo}
      summary=${assetLive(asset) ? "The music bed is generating." : !words(music.prompt) ? "Describe the music to get a quote. Skip this card if you will use your own track." : again ? html`<b>Another version</b>, ${seconds} s. It replaces the current bed and costs the same again.` : html`<b>1 music bed</b>, ${seconds} s`}
      goLabel=${again ? "Make another version…" : "Greenlight the music bed…"} />
  <//>`;
}

// ---- 6 review and hand-off ---------------------------------------------------------------------

function finishedFiles(project) {
  const rows = [];
  for (const shot of project.shots.list) {
    if (assetDone(shot.still)) rows.push({ id: "still:" + shot.id, shot: pad2(shot.n), kind: "Still", what: "still", asset: shot.still });
    if (assetDone(shot.clip)) rows.push({ id: "clip:" + shot.id, shot: pad2(shot.n), kind: ((VIDEO_TIERS[treatmentOf(shot).video] || {}).label || "Video") + " clip", what: "clip", asset: shot.clip });
  }
  for (const take of project.audio.takes) if (assetDone(take.asset)) rows.push({ id: "take:" + take.id, shot: "", kind: "Narration part " + take.n, what: "audio", asset: take.asset });
  const music = project.audio.music;
  if (music && assetDone(music.asset)) rows.push({ id: "music", shot: "", kind: "Music bed", what: "audio", asset: music.asset });
  for (const thumb of project.pack.thumbs) if (assetDone(thumb.asset)) rows.push({ id: "thumb:" + thumb.id, shot: "", kind: "Thumbnail", what: "image", asset: thumb.asset });
  return rows;
}

/** The edit list: every shot in order with what was made for it, then the sound. */
function handoffCsv(project) {
  const rows = [["Shot", "Kind", "Seconds on screen", "Spoken line", "What we see", "File", "Link", "Model", "Credits", "Approved"]];
  const line = (shot, kind, asset) => [shot ? shot.n : "", kind, shot ? shot.seconds : "", shot ? shot.line : "", shot ? shot.visual : "", asset ? asset.file || "" : "", asset ? asset.url || "" : "", asset ? asset.model || "" : "", asset && asset.credits != null ? asset.credits : "", asset ? (asset.approved ? "yes" : "no") : ""];
  for (const shot of project.shots.list) {
    const treatment = treatmentOf(shot);
    if (!treatment.still) { rows.push(line(shot, "Card, made in the editor", null)); continue; }
    if (assetDone(shot.still)) rows.push(line(shot, "Still", shot.still));
    if (assetDone(shot.clip)) rows.push(line(shot, ((VIDEO_TIERS[treatment.video] || {}).label || "Video") + " clip", shot.clip));
    if (!assetDone(shot.still) && !assetDone(shot.clip)) rows.push(line(shot, treatment.label + ", not made yet", null));
  }
  for (const take of project.audio.takes) if (assetDone(take.asset)) rows.push(["", "Narration part " + take.n, "", take.text, "", take.asset.file || "", take.asset.url || "", take.asset.model || "", take.asset.credits ?? "", ""]);
  const music = project.audio.music;
  if (music && assetDone(music.asset)) rows.push(["", "Music bed", music.seconds || "", "", music.prompt || "", music.asset.file || "", music.asset.url || "", music.asset.model || "", music.asset.credits ?? "", ""]);
  return toCsv(rows);
}

function ReviewCard({ project, busy, pending, canCheck }) {
  const pid = project.id;
  const check = useTask(checkKey(pid));
  const files = finishedFiles(project);
  const cards = project.shots.list.filter((shot) => !treatmentOf(shot).still);
  // The gallery is only refreshed between batches, so it does not reload on every finished job.
  const shown = useRef([]);
  if (!busy) shown.current = files.map((file) => ({ job_id: file.asset.jobId })).filter((job) => job.job_id);
  const csv = () => handoffCsv(getProject(pid));

  return html`<${Card} flush title=${html`<${Step} n="6">Review and hand-off<//>`} actions=${html`
    ${pending > 0 && html`<${Button} size="small" icon="refresh" busy=${check.running} disabled=${!canCheck || busy} title="Ask Higgsfield how the running jobs are doing. Free." onClick=${() => checkJobs(pid)}>Check running jobs<//>`}
    ${files.length > 0 && html`<${CopyButton} text=${csv} label="Copy edit list" />`}
    ${files.length > 0 && html`<${DownloadButton} filename=${slug(project.title) + "-edit-list.csv"} data=${csv} label="Download edit list" />`}
    <${Tag} kind=${files.length ? "go" : ""}>${plural(files.length, "finished file")}<//>`}>
    ${files.length === 0
      ? html`<div class="mk-pad"><p class="muted">Finished stills, clips and sound appear here with a link to each file, ready to pull into your editor. Nothing has been made yet.</p></div>`
      : html`
        <div class="mk-pad">
          <p class="muted">Everything made for this video. Open a file to look at it or save it; the edit list has the shot order, the spoken line and how long each shot is on screen.</p>
          <${Gallery} jobs=${shown.current} />
        </div>
        <table class="table">
          <thead><tr><th>Shot</th><th>Kind</th><th>File</th><th>Made with</th><th class="num">Credits</th><th></th></tr></thead>
          <tbody>${files.map((file) => html`<tr key=${file.id}>
            <td>${file.shot ? html`<span class="shot-n">${file.shot}</span>` : html`<span class="faint">–</span>`}</td>
            <td>${file.kind}${file.asset.approved ? html` <${Tag} kind="go">approved<//>` : null}</td>
            <td class="mono">${file.asset.file || html`<span class="faint">no file name</span>`}</td>
            <td class="mono faint">${file.asset.model || ""}</td>
            <td class="num">${file.asset.credits != null ? html`<${Credits} n=${file.asset.credits} />` : null}</td>
            <td class="num"><${SourceLink} url=${file.asset.url} title=${"Open " + file.what} /></td>
          </tr>`)}</tbody>
        </table>`}
    ${cards.length > 0 && html`<div class="mk-pad cards-todo">
      <div class="label">Cards to make in your editor</div>
      ${cards.map((shot) => html`<div class="row" key=${shot.id}><span class="shot-n">${pad2(shot.n)}</span><span>${shot.visual || shot.line}</span><span class="faint">${shot.seconds} s</span></div>`)}
    </div>`}
  <//>`;
}
