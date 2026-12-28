// 04 Shots. What each line of the script looks like, and what it is allowed to cost.
// Nothing on this screen spends Higgsfield credits: it plans, prices and edits. The only calls
// are to Claude (break the script into shots, polish a prompt), and only on a click.

import { html, useState, useEffect } from "../vendor/preact-htm.js";
import { useStore, useTask, getState, getProject, updateProject, openProject, confirmAction, toast } from "../lib/store.js";
import { ask } from "../lib/claude.js";
import { shotList, promptPolish } from "../lib/prompts.js";
import { isTerminal } from "../lib/higgs.js";
import { TREATMENTS, TREATMENT_ORDER, IMAGE_TIERS, VIDEO_TIERS, shotCost, planCost, fitToBudget, clipSeconds, stillPrice, clipPrice, narrationCredits, musicCredits } from "../lib/pricing.js";
import { uid, clamp, sum, fmtCredits, fmtClock, asArray, toCsv, wordCount, spokenText, speakSeconds, scriptParts } from "../lib/format.js";
import { Button, IconButton, Field, TextInput, TextArea, Select, Segmented, Card, Empty, Tag, Lamp, Credits, Meter, Stat, Thinking, TaskError, CopyButton, DownloadButton, AssetLine } from "../ui/kit.js";
import { StageHead, NextStage, useClaudeReady, Needs } from "../ui/parts.js";

const MAX_SHOTS = 120;
const USE_CASES = ["film_story", "illustration", "characters", "places", "nature_animals", "product", "people_lifestyle", "info_ui", "other"];
const USE_CASE_LABELS = { film_story: "Film scene", illustration: "Illustration", characters: "Characters", places: "Places", nature_animals: "Nature and animals", product: "Product", people_lifestyle: "People", info_ui: "Diagram or interface", other: "Other" };
const PRIORITIES = [
  { value: 1, label: "Must keep", title: "The video cannot lose this shot. Fit to budget touches it last." },
  { value: 2, label: "Normal" },
  { value: 3, label: "Simplify first", title: "The first shot to lose its upgrade when the budget is tight." },
];

// ---- a little memory that outlives a visit to this stage -------------------------------
// Proposals, suggested prompts and quotes are kept here (not in the saved project) so they are
// still there when the viewer comes back from another stage. Produce uses the same store.

const memo = new Map();
const watchers = new Set();
export function setMemo(key, value) {
  if (value == null) memo.delete(key); else memo.set(key, value);
  for (const fn of [...watchers]) fn();
}
export const getMemo = (key) => memo.get(key);
export function useMemoValue(key) {
  const [, bump] = useState(0);
  useEffect(() => { const fn = () => bump((n) => n + 1); watchers.add(fn); return () => watchers.delete(fn); }, []);
  return memo.get(key);
}

// ---- shared with Produce ---------------------------------------------------------------

export const pad2 = (n) => String(n).padStart(2, "0");
export const treatmentOf = (shot) => TREATMENTS[shot.treatment] || TREATMENTS.still;
export const assetLive = (asset) => !!(asset && asset.jobId && !isTerminal(asset.status));
export const assetDone = (asset) => !!(asset && asset.status === "completed");
export const assetFailed = (asset) => !!(asset && !assetDone(asset) && isTerminal(asset.status));
/** Nothing usable and nothing on its way: never made, or the last try failed. */
export const assetMissing = (asset) => !assetLive(asset) && !assetDone(asset);

/** Where one shot stands, as a signal lamp and two words. */
export function shotState(shot) {
  const treatment = treatmentOf(shot);
  if (!treatment.still) return { lamp: "", word: "Editor", title: "Made in your editor. Nothing to generate." };
  const { still, clip } = shot;
  if (assetLive(still) || assetLive(clip)) return { lamp: "live", word: "Generating", title: "Higgsfield is working on this shot." };
  if (treatment.video) {
    if (assetDone(clip)) return clip.approved ? { lamp: "go", word: "Ready", title: "The clip is approved." } : { lamp: "hold", word: "Clip to check", title: "The clip is finished. Look at it in Produce." };
    if (assetFailed(clip)) return { lamp: "cut", word: "Clip failed", title: "The last clip did not come back. Reword the prompt and redo it in Produce." };
  }
  if (assetFailed(still)) return { lamp: "cut", word: "Still failed", title: "The last still did not come back. Reword the prompt and redo it in Produce." };
  if (assetDone(still)) {
    if (!still.approved) return { lamp: "hold", word: "Still to check", title: "The still is finished. Look at it and approve it in Produce." };
    return treatment.video ? { lamp: "hold", word: "Ready to animate", title: "The still is approved. The clip is next." } : { lamp: "go", word: "Ready", title: "The still is approved." };
  }
  return { lamp: "", word: "Planned", title: "Not generated yet." };
}

/**
 * What the video's budget has to cover besides the pictures, so the shot list is planned
 * against what is really left: { total, held: [{ label, credits }], reserve, visuals }.
 */
export function budgetFor(project, settings) {
  const words = wordCount(spokenText(project.script.text)) || Math.round((project.targetSec / 60) * (settings.wpm || 150));
  const music = project.audio.music;
  const held = [
    { label: "3 thumbnail options", credits: 3 * stillPrice(settings, "thumb", "16:9") },
    project.audio.mode === "ai"
      ? { label: "Generated narration, about " + words + " words", credits: narrationCredits(words) }
      : { label: "Narration in your own voice", credits: 0 },
    music && (music.prompt || music.asset)
      ? { label: "Music bed, " + (Number(music.seconds) || 60) + " s", credits: musicCredits(Number(music.seconds) || 60) }
      : project.format === "short" ? { label: "No music bed planned", credits: 0 } : { label: "Music bed, 60 s", credits: musicCredits(60) },
  ];
  const reserve = sum(held, (item) => item.credits);
  const total = Math.max(0, Number(project.budget) || 0);
  return { total, held, reserve, visuals: Math.max(0, total - reserve) };
}

// ---- Claude output, read defensively -----------------------------------------------------

const text = (value, max) => (typeof value === "string" || typeof value === "number" ? String(value).slice(0, max).trim() : "");

function readShots(data) {
  const rows = asArray(data && data.shots).filter((row) => row && typeof row === "object").slice(0, MAX_SHOTS);
  const list = rows.map((row) => ({
    id: uid("s"), n: 0,
    section: text(row.section, 120),
    line: text(row.line, 1200),
    seconds: clamp(Math.round(Number(row.seconds)) || 5, 1, 120),
    visual: text(row.visual, 600),
    treatment: TREATMENT_ORDER.includes(row.treatment) ? row.treatment : "still",
    priority: [1, 2, 3].includes(Number(row.priority)) ? Number(row.priority) : 2,
    useCase: USE_CASES.includes(row.use_case) ? row.use_case : "film_story",
    imagePrompt: text(row.image_prompt, 1500),
    motionPrompt: text(row.motion_prompt, 1500),
    why: text(row.why, 400),
    clipSec: 5, still: null, clip: null,
  })).filter((shot) => shot.line || shot.visual || shot.imagePrompt);
  list.forEach((shot, index) => { shot.n = index + 1; });
  return { list, notes: text(data && data.notes, 1200) };
}

/** A prompt as plain words: no code fence, no wrapping quotes, no "Prompt:" label. */
function cleanPrompt(reply) {
  let out = String(reply || "").trim().replace(/^```[a-z]*\s*|\s*```$/gi, "").trim();
  out = out.replace(/^(new |rewritten |image |video )?prompt:\s*/i, "");
  if (/^["“].*["”]$/s.test(out)) out = out.slice(1, -1).trim();
  return out.slice(0, 1500);
}

// ---- keys ------------------------------------------------------------------------------

const breakKey = (pid) => "shots:" + pid + ":break";
const proposalKey = (pid) => "shots:" + pid + ":proposal";
const fitKey = (pid) => "shots:" + pid + ":fit";
const polishKey = (pid, shotId, kind) => "shots:" + pid + ":polish:" + shotId + ":" + kind;

const hasAsset = (shot) => !!((shot.still && shot.still.jobId) || (shot.clip && shot.clip.jobId));
const renumber = (list) => list.forEach((shot, index) => { shot.n = index + 1; });
const plural = (n, one, many) => n + " " + (n === 1 ? one : many || one + "s");

function splitByTreatment(list, settings, aspect) {
  const out = {};
  for (const shot of list) {
    const key = TREATMENTS[shot.treatment] ? shot.treatment : "still";
    out[key] = out[key] || { count: 0, credits: 0 };
    out[key].count++;
    out[key].credits += shotCost(shot, settings, aspect).total;
  }
  return out;
}
const splitWords = (split) => TREATMENT_ORDER.filter((key) => split[key]).map((key) => plural(split[key].count, TREATMENTS[key].label.toLowerCase(), key === "hero" ? "hero shots" : key === "motion" ? "motion shots" : key === "talk" ? "dialogue shots" : undefined)).join(", ");

function shotsCsv(project, settings) {
  return toCsv([
    ["Shot", "Section", "Spoken line", "Seconds", "What we see", "Treatment", "Priority", "Planned credits", "Image prompt", "Motion prompt", "Still", "Clip"],
    ...project.shots.list.map((shot) => [
      shot.n, shot.section, shot.line, shot.seconds, shot.visual, treatmentOf(shot).label, shot.priority,
      shotCost(shot, settings, project.aspect).total.toFixed(2), shot.imagePrompt, shot.motionPrompt,
      (shot.still && shot.still.url) || "", (shot.clip && shot.clip.url) || "",
    ]),
  ]);
}
const slug = (title) => (String(title || "video").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "video");

// ---- the stage ---------------------------------------------------------------------------

export function ShotsStage({ project }) {
  const pid = project.id;
  const settings = useStore((s) => s.settings);
  const claude = useClaudeReady();
  const breakTask = useTask(breakKey(pid));
  const proposal = useMemoValue(proposalKey(pid));
  const fitNote = useMemoValue(fitKey(pid));
  const [openId, setOpenId] = useState(null);

  const list = project.shots.list;
  const money = budgetFor(project, settings);
  const plan = planCost(list, settings, project.aspect);
  const split = splitByTreatment(list, settings, project.aspect);
  const over = plan.total > money.visuals + 0.001;
  const hasScript = !!project.script.text.trim();
  const scriptSec = speakSeconds(project.script.text, settings.wpm);
  const coveredSec = sum(list, (shot) => shot.seconds);
  const coverGap = scriptSec > 0 && list.length > 0 && Math.abs(coveredSec - scriptSec) > Math.max(4, scriptSec * 0.15);

  const edit = (id, patch) => updateProject(pid, (draft) => {
    const shot = draft.shots.list.find((s) => s.id === id);
    if (shot) Object.assign(shot, patch);
  });

  const applyShots = (parsed) => {
    updateProject(pid, (draft) => { draft.shots.list = parsed.list; draft.shots.notes = parsed.notes; });
    setMemo(proposalKey(pid), null);
    setMemo(fitKey(pid), null);
    setOpenId(null);
    toast(plural(parsed.list.length, "shot") + " planned.");
  };

  const breakIt = (fresh) => breakTask.run("Breaking the script into shots", async ({ signal, note }) => {
    const current = getProject(pid);
    if (!current) return;
    const state = getState();
    const budget = budgetFor(current, state.settings).visuals;
    // A long script is planned a couple of minutes at a time, so no single answer has to carry
    // fifty shots and risk being cut off. Each part gets its share of the budget by running time.
    const parts = scriptParts(current.script.text, state.settings.wpm);
    const whole = sum(parts, (part) => part.seconds) || 1;
    const parsed = { list: [], notes: "" };
    for (let index = 0; index < parts.length; index++) {
      const split = parts.length > 1;
      if (split) note("Part " + (index + 1) + " of " + parts.length);
      const prompt = shotList({
        channel: state.channel, project: current,
        budget: split ? budget * (parts[index].seconds / whole) : budget,
        part: split ? { text: parts[index].text, index: index + 1, count: parts.length, hero: index === 0 || index === parts.length - 1 } : null,
      });
      const { data } = await ask(prompt, { json: true, fresh, signal });
      const piece = readShots(data);
      parsed.list.push(...piece.list);
      if (piece.notes) parsed.notes = (parsed.notes ? parsed.notes + " " : "") + piece.notes;
    }
    parsed.list = parsed.list.slice(0, MAX_SHOTS);
    parsed.notes = parsed.notes.slice(0, 1200);
    renumber(parsed.list);
    if (!parsed.list.length) throw { code: "invalid_json", message: "No shots came back.", source: "claude" };
    // An existing list is never overwritten by an answer: the viewer compares, then replaces.
    const now = getProject(pid);
    if (now && now.shots.list.length) setMemo(proposalKey(pid), parsed);
    else applyShots(parsed);
  });

  const replaceWithProposal = async () => {
    const current = getProject(pid);
    const tracked = current ? current.shots.list.filter(hasAsset).length : 0;
    if (tracked) {
      const ok = await confirmAction({
        title: "Replace shots that are already generated?",
        body: plural(tracked, "shot") + " in the current list already " + (tracked === 1 ? "has" : "have") + " a generated still or clip. Replacing the list means this studio stops tracking those files. They stay in your Higgsfield library and the credits are not returned.",
        confirm: "Replace the list", danger: true,
      });
      if (!ok) return;
    }
    const latest = getMemo(proposalKey(pid));
    if (latest) applyShots(latest);
  };

  const fit = () => {
    const current = getProject(pid);
    if (!current) return;
    const state = getState();
    const cap = budgetFor(current, state.settings).visuals;
    const before = current.shots.list;
    const after = fitToBudget(before, state.settings, current.aspect, cap);
    const changes = after.map((shot, index) => ({ id: shot.id, n: shot.n, from: before[index].treatment, to: shot.treatment })).filter((change) => change.from !== change.to);
    if (changes.length) {
      updateProject(pid, (draft) => {
        for (const change of changes) { const shot = draft.shots.list.find((s) => s.id === change.id); if (shot) shot.treatment = change.to; }
      });
    }
    const total = planCost(after, state.settings, current.aspect).total;
    setMemo(fitKey(pid), { changes, total, cap, stillOver: total > cap + 0.001 });
  };
  const undoFit = () => {
    const note = getMemo(fitKey(pid));
    if (!note) return;
    updateProject(pid, (draft) => {
      for (const change of note.changes) { const shot = draft.shots.list.find((s) => s.id === change.id); if (shot && shot.treatment === change.to) shot.treatment = change.from; }
    });
    setMemo(fitKey(pid), null);
  };

  const addShot = () => {
    const id = uid("s");
    updateProject(pid, (draft) => {
      const at = openId ? draft.shots.list.findIndex((s) => s.id === openId) : -1;
      const previous = at >= 0 ? draft.shots.list[at] : draft.shots.list[draft.shots.list.length - 1];
      const shot = { id, n: 0, section: previous ? previous.section : "", line: "", seconds: 5, visual: "", treatment: "still", priority: 2, useCase: previous ? previous.useCase : "illustration", imagePrompt: "", motionPrompt: "", why: "", clipSec: 5, still: null, clip: null };
      if (draft.shots.list.length >= MAX_SHOTS) return;
      draft.shots.list.splice(at >= 0 ? at + 1 : draft.shots.list.length, 0, shot);
      renumber(draft.shots.list);
    });
    if (getProject(pid).shots.list.some((s) => s.id === id)) setOpenId(id);
    else toast("A shot list holds at most " + MAX_SHOTS + " shots.", "hold");
  };
  const move = (id, by) => updateProject(pid, (draft) => {
    const from = draft.shots.list.findIndex((s) => s.id === id);
    const to = from + by;
    if (from < 0 || to < 0 || to >= draft.shots.list.length) return;
    const [shot] = draft.shots.list.splice(from, 1);
    draft.shots.list.splice(to, 0, shot);
    renumber(draft.shots.list);
  });
  const remove = async (shot) => {
    if (hasAsset(shot)) {
      const ok = await confirmAction({
        title: "Delete shot " + pad2(shot.n) + "?",
        body: "This shot already has a generated still or clip. Deleting the shot means this studio stops tracking that file. It stays in your Higgsfield library and the credits are not returned.",
        confirm: "Delete the shot", danger: true,
      });
      if (!ok) return;
    }
    updateProject(pid, (draft) => { draft.shots.list = draft.shots.list.filter((s) => s.id !== shot.id); renumber(draft.shots.list); });
    if (openId === shot.id) setOpenId(null);
  };

  const breakLabel = list.length ? "Break the script again" : "Break the script into shots";
  const breakTitle = !hasScript ? "Write the script first." : claude.off ? "Claude is not available in this view." : "Claude reads the script and proposes a shot for every line or two. It spends no Higgsfield credits.";
  const actions = html`
    ${over && html`<${Button} icon="bolt" onClick=${fit} title="Downgrade the least important shots until the plan fits">Fit to budget<//>`}
    <${Button} kind=${list.length ? "" : "go"} icon="list" disabled=${!hasScript || !claude.ready || breakTask.running} title=${breakTitle} onClick=${() => breakIt(list.length > 0 || !!proposal)}>${breakLabel}<//>`;

  // Shots grouped under the script section they belong to.
  const groups = [];
  for (const shot of list) {
    const last = groups[groups.length - 1];
    if (last && last.section === (shot.section || "")) last.shots.push(shot);
    else groups.push({ section: shot.section || "", shots: [shot] });
  }
  const proposalPlan = proposal ? planCost(proposal.list, settings, project.aspect) : null;
  const tracked = list.filter(hasAsset).length;

  return html`<div class="page wide">
    <${StageHead} stage="shots" project=${project} actions=${actions} />

    ${!hasScript && html`<${Needs} action=${html`<${Button} size="small" onClick=${() => openProject(pid, "script")}>Go to Script<//>`}>
      <b>There is no script yet.</b> Shots are cut from its lines, so write the script first. You can still add shots by hand below.<//>`}
    ${hasScript && claude.off && html`<div class="note">Claude is not available in this view, so the script cannot be broken into shots automatically here. Shots can still be added and priced by hand.</div>`}

    <${Thinking} task=${breakTask} />
    <${TaskError} task=${breakTask} onRetry=${() => breakIt(true)} />

    ${proposal && html`<div class="note go" role="status">
      <div class="spread">
        <b>A new shot list is ready to compare</b>
        <span class="row">
          <${Button} size="small" kind="go" onClick=${replaceWithProposal}>Replace the current list<//>
          <${Button} size="small" onClick=${() => setMemo(proposalKey(pid), null)}>Discard<//>
        </span>
      </div>
      <div>Proposed: ${plural(proposal.list.length, "shot")} for about ${fmtCredits(proposalPlan.total)} credits (${splitWords(splitByTreatment(proposal.list, settings, project.aspect))}).
        Current: ${plural(list.length, "shot")} for about ${fmtCredits(plan.total)} credits.${proposalPlan.total > money.visuals + 0.001 ? " The proposal is over the budget for pictures; Fit to budget can trim it after you replace." : ""}</div>
      ${proposal.notes && html`<div class="muted">${proposal.notes}</div>`}
      ${tracked > 0 && html`<div><b>${plural(tracked, "current shot")} already ${tracked === 1 ? "has" : "have"} a generated still or clip.</b> Replacing the list stops tracking those files here. They stay in your Higgsfield library.</div>`}
    </div>`}

    <div class="split shots-top">
      <${Card} title="Budget for pictures">
        <div class="statrow">
          <${Stat} k="Planned" v=${fmtCredits(plan.total)} s=${list.length ? plural(list.length, "shot") + (plan.done > 0 ? ", " + fmtCredits(plan.done) + " already made" : "") : "no shots yet"} />
          <${Stat} k="Budget for pictures" v=${fmtCredits(money.visuals)} s=${fmtCredits(money.total) + " less " + fmtCredits(money.reserve) + " held back"} />
          <${Stat} k=${over ? "Over by" : "Left over"} v=${fmtCredits(Math.abs(money.visuals - plan.total))} s=${over ? "trim it with Fit to budget" : "unspent credits stay in your account"} />
          <${Stat} k="Script covered" v=${hasScript ? fmtClock(coveredSec) : "–"} s=${!hasScript ? "no script yet" : "of a " + fmtClock(scriptSec) + " script" + (!list.length ? "" : coverGap ? (coveredSec < scriptSec ? ". Some lines have no shot yet" : ". The shots run longer than the script") : ". The shots match it")} />
        </div>
        <${Meter} made=${plan.done} planned=${plan.total} cap=${money.visuals} />
        ${list.length > 0 && html`<div class="treat-split" aria-label="Plan by treatment">
          ${TREATMENT_ORDER.filter((key) => split[key]).map((key) => html`<span class="treat-chip" key=${key}>
            <b class="mono">${split[key].count}</b> ${TREATMENTS[key].label}
            ${split[key].credits > 0 ? html`<${Credits} n=${split[key].credits} />` : html`<span class="faint">free</span>`}
          </span>`)}
        </div>`}
        <div class="mk-held">
          <${Field} label="Budget for this video, in credits">
            <${TextInput} type="number" min="0" aria-label="Budget for this video, in credits" value=${String(project.budget)} onCommit=${(value) => updateProject(pid, (draft) => { draft.budget = clamp(Math.round(Number(value) || 0), 0, 100000); })} />
          <//>
          <div class="mk-held-list">
            <div class="label">Held back for the rest of the video</div>
            ${money.held.map((item) => html`<div class="spread" key=${item.label}><span class="muted">${item.label}</span>${item.credits > 0 ? html`<${Credits} n=${item.credits} approx />` : html`<span class="faint">free</span>`}</div>`)}
          </div>
        </div>
        ${over && html`<div class="note hold"><div class="spread"><span><b>The plan is ${fmtCredits(plan.total - money.visuals)} credits over.</b> Fit to budget downgrades the least important shots first: Hero and Dialogue to Motion, then Motion to Still.</span><${Button} size="small" icon="bolt" onClick=${fit}>Fit to budget<//></div></div>`}
        ${fitNote && html`<${FitNote} note=${fitNote} onUndo=${undoFit} onClose=${() => setMemo(fitKey(pid), null)} />`}
      <//>

      <${Card} title="What each treatment costs" flush>
        <table class="table treat-key">
          <tbody>${TREATMENT_ORDER.map((key) => {
            const treatment = TREATMENTS[key];
            const tier = treatment.video ? VIDEO_TIERS[treatment.video] : null;
            const still = treatment.still ? stillPrice(settings, settings.stillTier, project.aspect) : 0;
            const clip = tier ? clipPrice(settings, treatment.video, 5, project.aspect) : 0;
            return html`<tr key=${key}>
              <td><b>${treatment.label}</b><div class="muted">${treatment.blurb}</div>
                ${tier && html`<div class="faint mono">${tier.model}</div>`}</td>
              <td class="num">${still + clip > 0 ? html`<${Credits} n=${still + clip} />` : html`<span class="faint">free</span>`}
                ${tier && html`<div class="faint">still + 5 s</div>`}</td>
            </tr>`;
          })}</tbody>
        </table>
        <p class="faint treat-foot">Stills use the ${(IMAGE_TIERS[settings.stillTier] || IMAGE_TIERS.standard).label} tier. These are planning prices: Produce asks Higgsfield for a live quote before anything is made.</p>
      <//>
    </div>

    <${Card} title=${list.length ? "Shot list · " + plural(list.length, "shot") : "Shot list"} flush actions=${html`
      ${list.length > 0 && html`<${CopyButton} text=${() => shotsCsv(getProject(pid), getState().settings)} label="Copy as CSV" />`}
      ${list.length > 0 && html`<${DownloadButton} filename=${slug(project.title) + "-shots.csv"} data=${() => shotsCsv(getProject(pid), getState().settings)} label="Download CSV" />`}
      <${Button} size="small" icon="plus" onClick=${addShot}>Add a shot<//>`}>
      ${project.shots.notes && html`<p class="shot-notes muted">${project.shots.notes}</p>`}
      ${list.length === 0
        ? html`<div class="mk-pad"><${Empty} title="No shots yet" action=${hasScript && claude.ready ? html`<${Button} kind="go" icon="list" disabled=${breakTask.running} onClick=${() => breakIt(false)}>Break the script into shots<//>` : null}>
            A shot is one or two spoken sentences and what the viewer sees while they are said. Each one gets a treatment, from a free card made in your editor to a Hero clip, and the plan is priced before a single credit is spent.<//></div>`
        : html`<div class="shotlist">${groups.map((group, g) => html`<div key=${"g" + g + group.shots[0].id}>
            <div class="shot-section"><span>${group.section || "No section"}</span><span class="mono">${fmtClock(sum(group.shots, (shot) => shot.seconds))}</span></div>
            ${group.shots.map((shot) => html`<${ShotRow} key=${shot.id} project=${project} shot=${shot} settings=${settings} count=${list.length}
              open=${openId === shot.id} onToggle=${() => setOpenId(openId === shot.id ? null : shot.id)}
              edit=${edit} move=${move} remove=${remove} claudeReady=${claude.ready} />`)}
          </div>`)}</div>`}
    <//>

    <${NextStage} project=${project} from="shots" ready=${list.length > 0 && !over} hint=${!list.length ? "Plan the shots before producing anything." : over ? "The plan is over budget. You can still go on: every batch is quoted before it is made." : "Nothing has been spent yet. Produce quotes each batch before it is made."} />
  </div>`;
}

function FitNote({ note, onUndo, onClose }) {
  const words = note.changes.slice(0, 8).map((change) => "shot " + pad2(change.n) + " from " + TREATMENTS[change.from].label + " to " + TREATMENTS[change.to].label).join(", ");
  return html`<div class=${"note " + (note.stillOver ? "hold" : "go")} role="status">
    <div class="spread">
      <b>${note.changes.length ? "Fit to budget changed " + plural(note.changes.length, "shot") : note.stillOver ? "Nothing left to downgrade" : "The plan already fits"}</b>
      <span class="row">
        ${note.changes.length > 0 && html`<${Button} size="small" onClick=${onUndo}>Undo<//>`}
        <${IconButton} icon="x" label="Dismiss" onClick=${onClose} />
      </span>
    </div>
    ${note.changes.length > 0 && html`<div>Changed ${words}${note.changes.length > 8 ? " and " + (note.changes.length - 8) + " more" : ""}. The plan is now ${fmtCredits(note.total)} credits against ${fmtCredits(note.cap)}.</div>`}
    ${note.stillOver && html`<div>The plan is still ${fmtCredits(note.total - note.cap)} credits over${note.changes.length ? "" : ": every shot is already a Still or a Card, or its clip is already made"}. Turn stills into cards, delete shots, or raise the budget.</div>`}
  </div>`;
}

function TreatmentPicker({ shot, onPick }) {
  return html`<div class="seg mini" role="group" aria-label=${"Treatment for shot " + shot.n}>
    ${TREATMENT_ORDER.map((key) => html`<button type="button" key=${key} aria-pressed=${String(shot.treatment === key)} title=${TREATMENTS[key].blurb} onClick=${() => onPick(key)}>${TREATMENTS[key].label}</button>`)}
  </div>`;
}

function ShotRow({ project, shot, settings, count, open, onToggle, edit, move, remove, claudeReady }) {
  const cost = shotCost(shot, settings, project.aspect);
  const state = shotState(shot);
  return html`<div class=${"shot" + (open ? " open" : "")}>
    <div class="shot-row">
      <span class="shot-n" title=${"Shot " + shot.n}>${pad2(shot.n)}</span>
      <button type="button" class="shot-text" aria-expanded=${String(open)} onClick=${onToggle} title=${open ? "Close this shot" : "Open this shot to edit its prompts"}>
        <span class="line">${shot.line || html`<span class="faint">No spoken line yet</span>`}${shot.priority === 1 ? html` <${Tag}>Must keep<//>` : shot.priority === 3 ? html` <${Tag}>Simplify first<//>` : null}</span>
        <span class="visual">${shot.visual || "No picture described yet"}</span>
      </button>
      <${TreatmentPicker} shot=${shot} onPick=${(treatment) => edit(shot.id, { treatment })} />
      <span class="shot-sec mono" title="Seconds on screen">${shot.seconds} s</span>
      <span class="shot-cost" title=${cost.clip > 0 ? "Still " + fmtCredits(cost.still) + " plus clip " + fmtCredits(cost.clip) : "Planned credits"}>${cost.total > 0 ? html`<${Credits} n=${cost.total} />` : html`<span class="faint">free</span>`}</span>
      <span class="shot-state" title=${state.title}><${Lamp} state=${state.lamp} />${state.word}</span>
      <span class="shot-tools">
        <${IconButton} icon="up" label=${"Move shot " + shot.n + " up"} disabled=${shot.n <= 1} onClick=${() => move(shot.id, -1)} />
        <span class="mk-flip"><${IconButton} icon="up" label=${"Move shot " + shot.n + " down"} disabled=${shot.n >= count} onClick=${() => move(shot.id, 1)} /></span>
        <span class=${open ? "mk-flip" : ""}><${IconButton} icon="chevron" label=${(open ? "Close shot " : "Open shot ") + shot.n} onClick=${onToggle} /></span>
      </span>
    </div>
    ${open && html`<${ShotEditor} project=${project} shot=${shot} settings=${settings} edit=${edit} remove=${remove} claudeReady=${claudeReady} />`}
  </div>`;
}

function ShotEditor({ project, shot, settings, edit, remove, claudeReady }) {
  const treatment = treatmentOf(shot);
  const set = (patch) => edit(shot.id, patch);
  const tier = treatment.video ? VIDEO_TIERS[treatment.video] : null;
  const lengths = tier ? [4, 5, 6, 7, 8].filter((s) => s >= tier.min && s <= tier.max) : [];
  return html`<div class="shot-edit">
    <div class="grid2">
      <div class="stack">
        <${Field} label="Spoken line" hint="The words from the script this shot sits under.">
          <${TextArea} rows=${2} aria-label="Spoken line" value=${shot.line} onCommit=${(line) => set({ line })} />
        <//>
        <${Field} label="What we see">
          <${TextArea} rows=${2} aria-label="What we see" value=${shot.visual} placeholder="One sentence: the subject and what it is doing." onCommit=${(visual) => set({ visual })} />
        <//>
        <div class="shot-fields">
          <${Field} label="Section"><${TextInput} aria-label="Section" value=${shot.section} onCommit=${(section) => set({ section: section.slice(0, 120) })} /><//>
          <${Field} label="Seconds on screen"><${TextInput} type="number" min="1" max="120" aria-label="Seconds on screen" value=${String(shot.seconds)} onCommit=${(value) => set({ seconds: clamp(Math.round(Number(value)) || 5, 1, 120) })} /><//>
          <${Field} label="Kind of picture"><${Select} aria-label="Kind of picture" value=${shot.useCase || "film_story"} onChange=${(useCase) => set({ useCase })} options=${USE_CASES.map((value) => ({ value, label: USE_CASE_LABELS[value] }))} /><//>
        </div>
        <${Field} label="Priority" hint="Fit to budget simplifies low-priority shots first and leaves Must keep shots until last.">
          <${Segmented} label="Priority" value=${shot.priority || 2} onChange=${(priority) => set({ priority })} options=${PRIORITIES} />
        <//>
        <${Field} label="Why this treatment">
          <${TextInput} aria-label="Why this treatment" value=${shot.why} placeholder="What the viewer gets from it being a still, a clip or a card." onCommit=${(why) => set({ why: why.slice(0, 400) })} />
        <//>
      </div>
      <div class="stack">
        ${!treatment.still && html`<div class="note"><b>A card costs nothing.</b> It is text, a chart, a map or a screen capture you make in your editor, so there is no prompt to write. Image and video models draw words badly: keep every on-screen word on a card.</div>`}
        ${treatment.still && html`<${PromptField} project=${project} shot=${shot} kind="image" label="Image prompt" value=${shot.imagePrompt}
          hint="Subject first, then setting, light and framing. No text in the picture. The channel style is added automatically."
          onCommit=${(imagePrompt) => set({ imagePrompt })} claudeReady=${claudeReady} />`}
        ${treatment.video && html`<${PromptField} project=${project} shot=${shot} kind="motion" label="Motion prompt" value=${shot.motionPrompt}
          hint="One action and one camera move, then the sound. Finish with: no music, no subtitles."
          onCommit=${(motionPrompt) => set({ motionPrompt })} claudeReady=${claudeReady} />`}
        ${tier && html`<${Field} label="Clip length" hint=${"Short clips hold together best. " + tier.label + " costs about " + fmtCredits(clipPrice(settings, treatment.video, 1, project.aspect) / clipSeconds(treatment.video, 1)) + " credits a second."}>
          <${Segmented} label="Clip length" value=${clipSeconds(treatment.video, shot.clipSec)} onChange=${(clipSec) => set({ clipSec })} options=${lengths.map((value) => ({ value, label: value + " s" }))} />
        <//>`}
        ${(shot.still || shot.clip) && html`<dl class="kv">
          ${shot.still && html`<dt>Still</dt><dd><${AssetLine} asset=${shot.still} what="still" /></dd>`}
          ${shot.clip && html`<dt>Clip</dt><dd><${AssetLine} asset=${shot.clip} what="clip" /></dd>`}
        </dl>`}
      </div>
    </div>
    <div class="spread">
      <${Button} size="small" kind="danger" icon="trash" onClick=${() => remove(shot)}>Delete this shot<//>
      <span class="faint">Changes are saved as you type.</span>
    </div>
  </div>`;
}

/** A prompt box with "Polish prompt": Claude suggests a rewrite, the viewer reads it, then decides. */
function PromptField({ project, shot, kind, label, value, hint, onCommit, claudeReady }) {
  const key = polishKey(project.id, shot.id, kind);
  const task = useTask(key);
  const suggestion = useMemoValue(key);
  const [problem, setProblem] = useState("");
  const polish = (fresh) => task.run("Polishing the " + (kind === "motion" ? "motion" : "image") + " prompt for shot " + shot.n, async ({ signal }) => {
    const current = getProject(project.id);
    const now = current && current.shots.list.find((s) => s.id === shot.id);
    if (!now) return;
    const answer = await ask(promptPolish({ channel: getState().channel, shot: now, kind, problem: problem.trim() }), { light: true, fresh, signal });
    const clean = cleanPrompt(answer.text);
    if (!clean) throw { code: "empty_completion", message: "", source: "claude" };
    setMemo(key, clean);
  });
  return html`<div class="stack prompt-field">
    <${Field} label=${label} hint=${hint}>
      <${TextArea} rows=${4} aria-label=${label} value=${value} onCommit=${onCommit} />
    <//>
    <div class="row">
      <input class="input problem" aria-label="What was wrong with the last result (optional)" placeholder="Optional: what was wrong with the last result" value=${problem} onInput=${(event) => setProblem(event.target.value.slice(0, 300))} />
      <${Button} size="small" icon="edit" disabled=${!claudeReady || task.running} title=${claudeReady ? "Claude rewrites the prompt so the model is more likely to get it first time. It spends no Higgsfield credits." : "Claude is not available in this view."} onClick=${() => polish(!!suggestion)}>${value ? "Polish prompt" : "Write prompt"}<//>
    </div>
    <${Thinking} task=${task} />
    <${TaskError} task=${task} onRetry=${() => polish(true)} />
    ${suggestion && !task.running && html`<div class="note go mk-suggestion">
      <div class="label">Suggested prompt</div>
      <div class="mk-suggested">${suggestion}</div>
      <div class="row">
        <${Button} size="small" kind="go" icon="check" onClick=${() => { onCommit(suggestion); setMemo(key, null); setProblem(""); }}>Use this prompt<//>
        <${Button} size="small" icon="refresh" disabled=${!claudeReady} onClick=${() => polish(true)}>Try another<//>
        <${Button} size="small" kind="ghost" onClick=${() => setMemo(key, null)}>Discard<//>
      </div>
    </div>`}
  </div>`;
}
