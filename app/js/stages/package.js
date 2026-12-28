// Stage 06, Package: everything the YouTube upload form asks for, in the order it asks.
// Claude writes a first pass from the finished script; the creator chooses and edits. The only
// thing here that can spend Higgsfield credits is a thumbnail picture, and that goes through the
// same quote, greenlight, run path as every other generation.

import { html, useState } from "../vendor/preact-htm.js";
import { useStore, useTask, updateProject, getProject, getState, confirmAction, toast, openProject } from "../lib/store.js";
import { ask, claudeErrorCopy } from "../lib/claude.js";
import { packaging, postMortem } from "../lib/prompts.js";
import { thumbItems, quoteItems, runBatch, refreshPending } from "../lib/production.js";
import { priceKey } from "../lib/pricing.js";
import { isTerminal } from "../lib/higgs.js";
import { uid, asArray, asText, wordCount, fmtCredits, fmtClock, timeAgo } from "../lib/format.js";
import * as out from "../lib/exporters.js";
import { Button, IconButton, Field, TextInput, TextArea, Segmented, Check, Card, Empty, Tag, Lamp, Prose, SourceLink, Thinking, TaskError, CopyButton, DownloadButton, AssetLine, Gallery } from "../ui/kit.js";
import { StageHead, Needs, greenlight, useClaudeReady, useHiggsState } from "../ui/parts.js";

const TITLE_SOFT = 55;    // longer titles get cut off on phones and in search
const TITLE_HARD = 100;   // YouTube's limit
const DESCRIPTION_MAX = 5000;
const TAGS_MAX = 500;
const OVERLAY_WORDS = 4;
const LETTERS = "ABCDEFGH";

const CHECKS = [
  { key: "export", label: "Exported to spec", detail: (p) => "MP4, H.264, " + (p.aspect === "9:16" ? "1080 by 1920 vertical" : "1080p") + ", about 8 Mbps, AAC audio at 48 kHz, loudness near -14 LUFS." },
  { key: "captions", label: "Captions checked", detail: () => "Read the automatic captions once and fix names, numbers and anything misheard." },
  { key: "promise", label: "Title and thumbnail make one promise", detail: () => "The thumbnail adds to the title instead of repeating it, and the first spoken line confirms both." },
  { key: "sources", label: "Sources are in the description", detail: () => "Every fact in the script traces to a link a viewer can open." },
  { key: "disclosure", label: "Altered content question answered", detail: () => "Answered in YouTube Studio the same way as in the helper on this page." },
  { key: "endscreen", label: "End screen and pinned comment set", detail: () => "One next video on the end screen, and the pinned comment posted from your own account." },
];

const withDefaults = (project) => ({
  pack: { titles: [], title: "", thumbs: [], description: "", tags: "", pinned: "", disclosure: null, checks: {}, ...(project.pack || {}) },
  learn: { metrics: {}, notes: "", review: "", ...(project.learn || {}) },
});

export function PackageStage({ project }) {
  const { pack, learn } = withDefaults(project);
  const settings = useStore((s) => s.settings);
  const claude = useClaudeReady();
  const write = useTask("package:" + project.id + ":write");
  const edit = (mutate) => updateProject(project.id, (draft) => { draft.pack = withDefaults(draft).pack; mutate(draft.pack, draft); });

  const hasScript = wordCount(project.script.text) >= 20;
  const hasContent = pack.titles.length > 0 || pack.thumbs.length > 0 || !!pack.description.trim() || !!String(pack.tags).trim() || !!pack.pinned.trim();

  const writePackage = async () => {
    if (hasContent) {
      const ok = await confirmAction({
        title: "Write the package again?",
        body: "This replaces the titles, description, tags and pinned comment on this page, including anything you edited by hand, and any thumbnail ideas you have not generated yet. Your chosen title, the alternates you marked and your generated thumbnails are kept.",
        confirm: "Replace them",
      });
      if (!ok) return;
    }
    write.run("Writing titles, thumbnail ideas and the description", async ({ signal }) => {
      const current = getProject(project.id);
      const result = await ask(packaging({ channel: getState().channel, project: current }), { json: true, fresh: hasContent, signal });
      const next = readPackage(result.data);
      if (!next) throw { code: "invalid_json", message: "The reply had no titles and no description.", source: "claude" };
      updateProject(project.id, (draft) => {
        const p = (draft.pack = withDefaults(draft).pack);
        // What the creator already decided survives: the chosen title, marked alternates and
        // any thumbnail that has been generated.
        const keptTitle = p.title;
        const marked = p.titles.filter((entry) => entry.alt && entry.title && entry.title !== keptTitle);
        p.titles = next.titles;
        for (const entry of marked.reverse()) {
          const match = p.titles.find((other) => other.title === entry.title);
          if (match) match.alt = true;
          else p.titles.unshift({ title: entry.title, angle: entry.angle || "your pick", alt: true });
        }
        if (keptTitle && !p.titles.some((entry) => entry.title === keptTitle)) p.titles.unshift({ title: keptTitle, angle: "your choice" });
        const made = p.thumbs.filter((thumb) => thumb.asset && thumb.asset.jobId);
        const same = (a, b) => a.prompt.trim().toLowerCase() === b.prompt.trim().toLowerCase();
        p.thumbs = [...made, ...next.thumbs.filter((thumb) => !made.some((kept) => same(kept, thumb)))];
        if (next.description) p.description = next.description;
        if (next.tags) p.tags = next.tags;
        if (next.pinned) p.pinned = next.pinned;
      });
      toast(pack.title ? "Package rewritten. Your chosen title was kept." : "Package written. Choose your title.");
    });
  };

  return html`<div class="page ship">
    <${StageHead} stage="package" project=${project} actions=${html`
      <${Button} kind=${hasContent ? "" : "go"} icon=${hasContent ? "refresh" : "edit"} disabled=${claude.off || write.running || !hasScript} onClick=${writePackage}
        title=${!hasScript ? "Write the script first" : claude.off ? "Claude is not available in this view" : ""}>${hasContent ? "Write it again" : "Write the package"}<//>`} />

    <${Ready} project=${project} pack=${pack} />

    ${!hasScript && html`<${Needs} action=${html`<${Button} size="small" onClick=${() => openProject(project.id, "script")}>Open Script<//>`}>
      <b>Claude writes the package from your finished script.</b> There is no script yet, so that button is off. You can still fill in every field here by hand.
    <//>`}
    ${claude.off && hasScript && !write.error && html`<${ClaudeOff} />`}
    <${Thinking} task=${write} />
    <${TaskError} task=${write} onRetry=${writePackage} />

    <${Titles} project=${project} pack=${pack} edit=${edit} />
    <${Thumbnails} project=${project} pack=${pack} edit=${edit} settings=${settings} />
    <${Description} project=${project} pack=${pack} edit=${edit} wpm=${settings.wpm} />
    <${TagsAndComment} pack=${pack} edit=${edit} />
    <div class="grid2 pk-pair">
      <${Disclosure} pack=${pack} edit=${edit} />
      <${Checklist} project=${project} pack=${pack} edit=${edit} />
    </div>
    <${Exports} project=${project} />
    <${AfterLive} project=${project} learn=${learn} claudeOff=${claude.off} />
  </div>`;
}

/** Why Claude's buttons are off, in the same words the studio uses for a failed Claude call. */
function ClaudeOff() {
  const reason = useStore((s) => s.claude.reason);
  const copy = claudeErrorCopy({ code: reason || "unavailable" });
  return html`<div class="note hold" role="status"><b>${copy.title}.</b> ${copy.body} Until then Claude cannot write the package, and every field below can still be filled in by hand.</div>`;
}

/** Claude's packaging reply, checked piece by piece. Null when nothing in it is usable. */
function readPackage(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const seen = new Set();
  const titles = asArray(data.titles).map((entry) => {
    const title = asText(typeof entry === "string" ? entry : entry && typeof entry === "object" ? entry.title : "", 120).replace(/\s+/g, " ").trim();
    const angle = asText(entry && typeof entry === "object" && typeof entry.angle === "string" ? entry.angle : "", 40).trim();
    return { title, angle };
  }).filter((entry) => entry.title && !seen.has(entry.title.toLowerCase()) && seen.add(entry.title.toLowerCase())).slice(0, 12);
  const thumbs = asArray(data.thumbs).filter((entry) => entry && typeof entry === "object").map((entry) => ({
    id: uid("th"), concept: asText(typeof entry.concept === "string" ? entry.concept : "", 400).trim(), text: asText(typeof entry.text === "string" ? entry.text : "", 60).trim(),
    prompt: asText(typeof entry.prompt === "string" ? entry.prompt : "", 1500).trim(), asset: null,
  })).filter((thumb) => thumb.prompt || thumb.concept).slice(0, 4);
  const description = asText(typeof data.description === "string" ? data.description : "", DESCRIPTION_MAX).trim();
  const tags = (typeof data.tags === "string" ? out.tagList(data.tags) : asArray(data.tags).filter((tag) => typeof tag === "string").map((tag) => tag.replace(/[,\n]/g, " ").trim()))
    .filter(Boolean).map((tag) => tag.slice(0, 60)).slice(0, 20).join(", ");
  const pinned = asText(typeof data.pinned === "string" ? data.pinned : "", 500).trim();
  if (!titles.length && !description) return null;
  return { titles, thumbs, description, tags, pinned };
}

// ---- summary -----------------------------------------------------------------

function Ready({ project, pack }) {
  const made = pack.thumbs.filter((thumb) => thumb.asset && thumb.asset.status === "completed").length;
  const running = pack.thumbs.some((thumb) => thumb.asset && thumb.asset.jobId && !isTerminal(thumb.asset.status));
  const verdict = out.disclosureVerdict(pack.disclosure);
  const checked = CHECKS.filter((check) => pack.checks[check.key]).length;
  const links = out.linksIn(pack.description).length;
  const cells = [
    { name: "Title", state: pack.title ? (pack.title.length > TITLE_SOFT ? "hold" : "go") : pack.titles.length ? "hold" : "", text: pack.title ? pack.title.length + " characters" + (pack.title.length > TITLE_SOFT ? ", may be cut off" : "") : pack.titles.length ? "Choose one of " + pack.titles.length : "Not written" },
    { name: "Thumbnail", state: made ? "go" : running ? "live" : pack.thumbs.length ? "hold" : "", text: made ? made + " picture" + (made === 1 ? "" : "s") + " ready" : running ? "Generating" : pack.thumbs.length ? pack.thumbs.length + (pack.thumbs.length === 1 ? " idea" : " ideas") + ", none made" : "No ideas yet" },
    { name: "Description", state: pack.description.trim() ? (links ? "go" : "hold") : "", text: pack.description.trim() ? (links ? links + " source link" + (links === 1 ? "" : "s") : "No source links") : "Not written" },
    { name: "Disclosure", state: verdict ? "go" : "", text: verdict === "yes" ? "Answer Yes" : verdict === "no" ? "Not required" : "Not answered" },
    { name: "Checklist", state: checked === CHECKS.length ? "go" : checked ? "hold" : "", text: checked + " of " + CHECKS.length + " checked" },
  ];
  const done = cells.filter((cell) => cell.state === "go").length;
  return html`<div class="statrow pk-ready" role="status" aria-label=${done + " of " + cells.length + " parts of the package are ready"}>
    ${cells.map((cell) => html`<div class="stat" key=${cell.name}>
      <div class="k"><${Lamp} state=${cell.state} /> ${cell.name}</div>
      <div class="pk-what">${cell.text}</div>
    </div>`)}
  </div>`;
}

// ---- titles ------------------------------------------------------------------

function Titles({ project, pack, edit }) {
  const main = pack.title;
  const alternates = pack.titles.filter((entry) => entry.alt && entry.title !== main).length;
  const longForm = project.format !== "short";

  const choose = (index) => edit((p) => { const entry = p.titles[index]; if (entry && entry.title.trim()) { p.title = entry.title; entry.alt = false; } });
  const toggleAlt = (index) => edit((p) => {
    const entry = p.titles[index];
    if (!entry) return;
    if (entry.alt) entry.alt = false;
    else if (p.titles.filter((other) => other.alt && other.title !== p.title).length < 2) entry.alt = true;
  });
  const change = (index, value) => edit((p) => {
    const entry = p.titles[index];
    if (!entry) return;
    const next = String(value).replace(/\s+/g, " ").slice(0, 120);
    if (p.title && p.title === entry.title) p.title = next.trim();
    entry.title = next;
  });
  const remove = (index) => edit((p) => { const [gone] = p.titles.splice(index, 1); if (gone && p.title === gone.title) p.title = ""; });
  const add = () => edit((p) => { p.titles.push({ title: "", angle: "yours" }); });
  const addWorking = () => edit((p) => { p.titles.push({ title: project.title, angle: "working title" }); p.title = project.title; });
  const rename = () => { updateProject(project.id, (draft) => { draft.title = main; }); toast("The video is now called “" + main + "” everywhere in the studio."); };

  return html`<${Card} title="Title" actions=${html`<${Button} size="small" icon="plus" onClick=${add}>Add a title<//>`}>
    ${pack.titles.length === 0
      ? html`<${Empty} title="No titles yet" action=${project.title ? html`<${Button} onClick=${addWorking}>Use the working title<//>` : null}>
          Write the package to get ten options, each a different angle on the same true promise, or add your own. Keep titles under about ${TITLE_SOFT} characters so they are not cut off on phones.
        <//>`
      : html`
        <p class="muted">Choose the main title. Keep it under about ${TITLE_SOFT} characters so it is not cut off on phones and in search. ${longForm
          ? "Mark up to two more as alternates: YouTube's Test and Compare can run three titles against each other on long-form videos, from YouTube Studio on a computer."
          : "Test and Compare is for long-form videos, so alternates on a Short are only a note to yourself."}</p>
        <div class="pk-titles">
          ${pack.titles.map((entry, index) => {
            const isMain = !!main && entry.title === main;
            const length = entry.title.trim().length;
            const over = length > TITLE_SOFT;
            return html`<div class=${"pk-title" + (isMain ? " pk-title-main" : "")} key=${index}>
              <button type="button" class="btn small pk-pick" aria-pressed=${String(isMain)} disabled=${!entry.title.trim()} onClick=${() => choose(index)} title=${isMain ? "This is the main title" : "Make this the main title"}>${isMain ? "Main" : "Use"}</button>
              <${TextInput} value=${entry.title} onCommit=${(value) => change(index, value)} placeholder="Type a title" maxlength="120" aria-label=${"Title option " + (index + 1)} />
              <span class=${"pk-count mono" + (over ? " pk-over" : "")} title=${length > TITLE_HARD ? "Over YouTube's limit of " + TITLE_HARD + " characters" : over ? "Over " + TITLE_SOFT + " characters: likely to be cut off" : "Characters"}>${length}</span>
              <span class="pk-angle">${entry.angle && html`<${Tag}>${entry.angle}<//>`}</span>
              <button type="button" class="btn small pk-ab" aria-pressed=${String(!!entry.alt && !isMain)} disabled=${isMain || !entry.title.trim() || (!entry.alt && alternates >= 2)} onClick=${() => toggleAlt(index)}
                title=${isMain ? "The main title is always in the test" : entry.alt ? "Remove from the alternates" : alternates >= 2 ? "Two alternates are already marked" : "Mark as an alternate to test against the main title"}>A/B</button>
              <${IconButton} icon="x" label=${"Remove title option " + (index + 1)} onClick=${() => remove(index)} />
            </div>`;
          })}
        </div>
        ${pack.titles.some((entry) => entry.title.trim().length > TITLE_HARD) && html`<div class="note cut"><b>A title is over YouTube's limit of ${TITLE_HARD} characters.</b> Shorten it before you upload.</div>`}
        ${!main && html`<div class="note hold">No main title chosen yet. Press <b>Use</b> beside the one that makes the clearest promise the video keeps.</div>`}
        ${main && project.title !== main && html`<div class="note"><div class="spread">
          <span>The studio still calls this video “${project.title || "Untitled video"}”.</span>
          <${Button} size="small" onClick=${rename}>Rename the video to match<//>
        </div></div>`}
      `}
  <//>`;
}

// ---- thumbnails ----------------------------------------------------------------

// Batches Higgsfield asked an "unlimited allowance or credits?" question about, kept outside the
// component so the question survives a visit to another stage: project id -> quoted items.
const unlimWaiting = new Map();

function Thumbnails({ project, pack, edit, settings }) {
  const higgs = useHiggsState();
  const noConnectors = useStore((s) => s.caps.mcp === "off");
  const task = useTask("package:" + project.id + ":batch:thumbs");
  const pending = useTask("package:" + project.id + ":pending");
  const [picked, setPicked] = useState([]);

  const thumbs = pack.thumbs;
  const chosen = thumbs.filter((thumb) => picked.includes(thumb.id) && thumb.prompt.trim());
  const running = thumbs.filter((thumb) => thumb.asset && thumb.asset.jobId && !isTerminal(thumb.asset.status));
  const finished = thumbs.filter((thumb) => thumb.asset && thumb.asset.status === "completed" && thumb.asset.jobId);
  const lastQuote = settings.prices && settings.prices[priceKey("img", "thumb", "16:9")];
  const letter = (thumb) => LETTERS[thumbs.indexOf(thumb)] || "";
  const unlimAsk = task.error && task.error.code === "unlim_choice" && unlimWaiting.has(project.id);

  const patch = (id, change) => edit((p) => { const thumb = p.thumbs.find((t) => t.id === id); if (thumb) Object.assign(thumb, change); });
  const toggle = (id, on) => setPicked(on ? [...picked.filter((x) => x !== id), id] : picked.filter((x) => x !== id));
  const add = () => edit((p) => { p.thumbs.push({ id: uid("th"), concept: "", text: "", prompt: "", asset: null }); });
  const remove = async (thumb) => {
    if (thumb.asset && thumb.asset.jobId) {
      const ok = await confirmAction({ title: "Remove this thumbnail?", body: "The idea and its link are removed from this page. The picture itself stays in your Higgsfield library.", confirm: "Remove", danger: true });
      if (!ok) return;
    }
    edit((p) => { p.thumbs = p.thumbs.filter((t) => t.id !== thumb.id); });
    setPicked(picked.filter((x) => x !== thumb.id));
  };
  const keep = (thumb) => edit((p) => { const t = p.thumbs.find((x) => x.id === thumb.id); if (t && t.asset) t.asset.approved = !t.asset.approved; });

  // Submits items the viewer has already greenlit. Used once after the Greenlight button and
  // again only when the viewer answers Higgsfield's "which balance pays?" question.
  const submit = (items, taskHandle, useUnlim) => runBatch({ projectId: project.id, what: items.length === 1 ? "Thumbnail" : items.length + " thumbnails", items, task: taskHandle, useUnlim })
    .then((result) => {
      unlimWaiting.delete(project.id);
      // Untick only what was just made, so an idea ticked while the batch ran stays ticked.
      const made = new Set(items.map((item) => String(item.key).split(":")[1]));
      setPicked((now) => now.filter((id) => !made.has(id)));
      if (result.failed) toast(result.failed + " of " + items.length + (items.length === 1 ? " thumbnail" : " thumbnails") + " did not finish. Higgsfield normally refunds failed generations.", "hold");
      else toast(items.length === 1 ? "Thumbnail ready. Open it from its card." : items.length + " thumbnails ready. Open them from their cards.");
    }, (error) => {
      if (error && error.code === "unlim_choice") unlimWaiting.set(project.id, items);
      throw error;
    });

  // One paid batch at a time across the whole studio, so two balance checks never overlap.
  const otherBatch = () => { const tasks = getState().tasks; return Object.keys(tasks).some((key) => key.includes(":batch:") && tasks[key].running); };
  const quoteAndRun = () => otherBatch() ? toast("Another batch is still running. Try again when it has finished.", "hold") : task.run("Asking Higgsfield for a price", async (handle) => {
    const fresh = getProject(project.id);
    const list = fresh.pack.thumbs.filter((thumb) => picked.includes(thumb.id) && thumb.prompt.trim());
    if (!list.length) return;
    const items = thumbItems(fresh, list);
    items.forEach((item, n) => { item.label = "Thumbnail " + (LETTERS[fresh.pack.thumbs.indexOf(list[n])] || n + 1); });
    await quoteItems(items, { signal: handle.signal });
    handle.note("Waiting for your greenlight");
    const go = await greenlight({
      projectId: project.id, title: items.length === 1 ? "Greenlight this thumbnail?" : "Greenlight " + items.length + " thumbnails?", items,
      note: "A 16:9 picture at 2K with no words in it. You add the overlay text in your editor." + (list.some((thumb) => thumb.asset && thumb.asset.jobId) ? " Making one again replaces its link here; the earlier picture stays in your Higgsfield library." : ""),
    });
    if (!go) return;
    await submit(items, handle);
  });
  const answerUnlim = (useUnlim) => {
    const items = unlimWaiting.get(project.id);
    if (!items) return;
    task.clearError();
    task.run(useUnlim ? "Submitting on your unlimited allowance" : "Submitting for credits", (handle) => submit(items, handle, useUnlim));
  };
  const dropUnlim = () => { unlimWaiting.delete(project.id); task.clearError(); };
  const checkRunning = () => pending.run("Checking on your thumbnails", async ({ signal }) => {
    const settled = await refreshPending(project.id, { signal });
    toast(settled ? settled + (settled === 1 ? " job is" : " jobs are") + " no longer generating. Each card shows how it ended." : "Still generating. Check again in a minute.", settled ? "go" : "hold");
  });

  return html`<${Card} title="Thumbnail" actions=${html`<${Button} size="small" icon="plus" onClick=${add}>Add an idea<//>`}>
    ${thumbs.length === 0
      ? html`<${Empty} title="No thumbnail ideas yet">
          Write the package to get three ideas, or add your own. Each one is a picture prompt and a few words of overlay text that add to the title rather than repeat it.
        <//>`
      : html`
        <p class="muted">The picture is generated <b>without any words on purpose</b>: image models garble lettering, so the overlay text is added in your editor, where you control the font. Tick the ideas worth paying for. ${project.format === "short" ? "On a Short, YouTube mostly shows a frame from the video, so check what the upload screen offers before you spend credits here." : ""}</p>
        <div class="pk-thumbs">
          ${thumbs.map((thumb) => {
            const words = wordCount(thumb.text);
            const made = !!(thumb.asset && thumb.asset.jobId);
            const done = made && thumb.asset.status === "completed";
            return html`<div class=${"pk-thumb" + (picked.includes(thumb.id) ? " pk-picked" : "")} key=${thumb.id}>
              <div class="pk-thumb-head">
                <b>Idea ${letter(thumb)}</b>
                <span class="pk-grow"></span>
                ${done && html`<button type="button" class="btn small pk-keep" aria-pressed=${String(!!thumb.asset.approved)} onClick=${() => keep(thumb)} title="Mark the picture you will upload">${thumb.asset.approved ? "Keeper" : "Keep"}</button>`}
                <${IconButton} icon="trash" label=${"Remove idea " + letter(thumb)} onClick=${() => remove(thumb)} />
              </div>
              <div class="pk-thumb-state"><${AssetLine} asset=${thumb.asset} what="thumbnail" /></div>
              <${Field} label="What it shows">
                <${TextArea} value=${thumb.concept} onCommit=${(value) => patch(thumb.id, { concept: value.slice(0, 400) })} rows=${2} placeholder="One focal subject, strong contrast, readable at phone size" aria-label=${"Idea " + letter(thumb) + ": what it shows"} />
              <//>
              <${Field} label="Overlay text, added in your editor" hint=${words > OVERLAY_WORDS ? null : "Up to " + OVERLAY_WORDS + " words that add to the title."}>
                <${TextInput} value=${thumb.text} onCommit=${(value) => patch(thumb.id, { text: value.slice(0, 60) })} placeholder="e.g. NOT SPEED" aria-label=${"Idea " + letter(thumb) + ": overlay text"} />
                ${words > OVERLAY_WORDS && html`<div class="note hold">${words} words is too many to read at phone size. Cut it to ${OVERLAY_WORDS} or fewer.</div>`}
              <//>
              <${Field} label="Picture prompt" hint="Your channel's style bible is added automatically. Leave empty space where the words will go.">
                <${TextArea} kind="code" value=${thumb.prompt} onCommit=${(value) => patch(thumb.id, { prompt: value.slice(0, 1500) })} rows=${4} placeholder="Subject first, then setting, light and framing. No text in the image, no real people." aria-label=${"Idea " + letter(thumb) + ": picture prompt"} />
              <//>
              <div class="spread">
                <${Check} checked=${picked.includes(thumb.id)} onChange=${(on) => toggle(thumb.id, on)}>${made ? "Make it again" : "Generate this one"}<//>
                <${CopyButton} text=${thumb.prompt} label="Copy prompt" />
              </div>
              ${picked.includes(thumb.id) && !thumb.prompt.trim() && html`<div class="note hold">Write a picture prompt first.</div>`}
            </div>`;
          })}
        </div>

        ${noConnectors
          ? html`<div class="note hold" role="status"><b>Connectors are not available in this view</b>, so thumbnails cannot be generated from here. Open this studio inside Claude while signed in, or copy a prompt and run it in Higgsfield yourself.</div>`
          : higgs === "off" && !task.error && !task.running && html`<div class="note hold" role="status"><b>Higgsfield could not be reached last time.</b> Connect it in Claude under Settings, Connectors, then ask for the quote again. Asking is free.</div>`}
        <div class="spread pk-thumb-foot">
          <span class="muted">${lastQuote && Number.isFinite(lastQuote.credits)
            ? html`The last quote was <b class="mono">${fmtCredits(lastQuote.credits)}</b> ${lastQuote.credits === 1 ? "credit" : "credits"} a picture. `
            : ""}Quotes are free. Nothing is generated until you greenlight the price.</span>
          <span class="row">
            ${running.length > 0 && !task.running && html`<${Button} size="small" icon="refresh" busy=${pending.running} onClick=${checkRunning}>Check ${running.length} still generating<//>`}
            <${Button} kind="go" icon="bolt" disabled=${!chosen.length || noConnectors || task.running || unlimAsk} onClick=${quoteAndRun}>${chosen.length ? "Get a quote for " + chosen.length + (chosen.length === 1 ? " thumbnail" : " thumbnails") : "Tick an idea to quote it"}<//>
          </span>
        </div>
        <${Thinking} task=${task} />
        <${Thinking} task=${pending} />
        ${unlimAsk
          ? html`<div class="note hold" role="alert">
              <b>Higgsfield asks which balance should pay.</b> It says this model is covered by an unlimited allowance on your plan. Nothing has been submitted yet.
              <div class="row" style=${{ marginTop: "8px" }}>
                <${Button} size="small" kind="go" onClick=${() => answerUnlim(true)}>Use the unlimited allowance<//>
                <${Button} size="small" onClick=${() => answerUnlim(false)}>Pay with credits as quoted<//>
                <${Button} size="small" kind="ghost" onClick=${dropUnlim}>Cancel the batch<//>
              </div>
            </div>`
          : html`<${TaskError} task=${task} onRetry=${chosen.length ? quoteAndRun : null} />`}
        <${TaskError} task=${pending} onRetry=${checkRunning} />
        ${finished.length > 0 && html`<${Gallery} jobs=${finished.map((thumb) => ({ job_id: thumb.asset.jobId }))} height=${380} />`}
      `}
  <//>`;
}

// ---- description -----------------------------------------------------------------

function Description({ project, pack, edit, wpm }) {
  const chapters = out.chapterList(project.script.text, wpm);
  const sources = out.sourcesList(project);
  const unopened = sources.filter((source) => !source.opened).length;
  const strangers = out.unknownLinks(pack.description, project);
  const length = pack.description.length;
  const hasChapters = out.hasBlock(pack.description, "Chapters");
  const hasSources = out.hasBlock(pack.description, "Sources");

  const putChapters = () => { edit((p) => { p.description = out.upsertBlock(p.description, "Chapters", out.chaptersBlock(chapters.chapters), "Sources").slice(0, DESCRIPTION_MAX); }); toast(hasChapters ? "Chapters refreshed." : "Chapters added to the description."); };
  const putSources = () => { edit((p) => { p.description = out.upsertBlock(p.description, "Sources", out.sourcesBlock(sources)).slice(0, DESCRIPTION_MAX); }); toast(hasSources ? "Sources refreshed." : "Sources added to the description."); };

  return html`<${Card} title="Description" actions=${html`<${CopyButton} text=${() => getProject(project.id).pack.description} label="Copy description" />`}>
    <div class="split pk-desc">
      <div class="stack">
        <${TextArea} value=${pack.description} onCommit=${(value) => edit((p) => { p.description = value.slice(0, DESCRIPTION_MAX); })} rows=${14} placeholder="Two sentences that restate the promise in the words people search for. Then what the viewer will learn, the chapters, and your sources." aria-label="Description" />
        <div class="spread">
          <span class=${"faint mono pk-nowrap" + (length > DESCRIPTION_MAX * 0.96 ? " pk-over" : "")}>${length.toLocaleString("en-US")} of ${DESCRIPTION_MAX.toLocaleString("en-US")} characters</span>
          <span class="faint">The first two lines show before “more”, so they carry the promise.</span>
        </div>
        ${strangers.length > 0 && html`<div class="note hold">
          <b>${strangers.length === 1 ? "One link here is" : strangers.length + " links here are"} not in this video's research.</b> Open ${strangers.length === 1 ? "it" : "each one"} and check it is real and says what you think before you publish:
          <ul class="pk-plain">${strangers.slice(0, 6).map((url) => html`<li key=${url}><${SourceLink} url=${url} title=${url.length > 70 ? url.slice(0, 70) + "…" : url} /></li>`)}</ul>
        </div>`}
      </div>

      <div class="stack">
        <div class="pk-helper">
          <div class="spread"><h3>Chapters</h3>${chapters.chapters.length > 0 && html`<${Button} size="small" onClick=${putChapters}>${hasChapters ? "Refresh chapters" : "Insert chapters"}<//>`}</div>
          ${chapters.chapters.length > 0
            ? html`<ol class="pk-chapters">${chapters.chapters.map((chapter) => html`<li key=${chapter.start}><span class="mono">${out.stamp(chapter.start)}</span><span>${chapter.title}</span></li>`)}</ol>
              <p class="faint">Built from your script's sections. Times are estimated at ${wpm} words a minute, so replace them with the real times from your edit.</p>`
            : html`<p class="muted">${chapters.reason}</p>`}
        </div>
        <div class="pk-helper">
          <div class="spread"><h3>Sources</h3>${sources.length > 0 && html`<${Button} size="small" onClick=${putSources}>${hasSources ? "Refresh sources" : "Insert sources"}<//>`}</div>
          ${sources.length > 0
            ? html`<p class="muted">${sources.length} ${sources.length === 1 ? "source" : "sources"} from the claims this video uses.</p>
              ${unopened > 0 && html`<div class="note hold">You have not opened ${unopened === sources.length ? (unopened === 1 ? "it" : "any of them") : unopened + " of them"} yet. Open each source in Research before you cite it.
                <div style=${{ marginTop: "6px" }}><${Button} size="small" onClick=${() => openProject(project.id, "research")}>Open Research<//></div></div>`}`
            : html`<p class="muted">No claims with links are marked for use in Research, so there is nothing to credit yet.</p>`}
        </div>
      </div>
    </div>
  <//>`;
}

function TagsAndComment({ pack, edit }) {
  const tags = out.tagList(pack.tags);
  const length = tags.join(",").length;
  return html`<div class="grid2 pk-pair">
    <${Card} title="Tags" actions=${html`<${CopyButton} text=${() => out.tagList(pack.tags).join(", ")} label="Copy tags" />`}>
      <${TextArea} value=${pack.tags} onCommit=${(value) => edit((p) => { p.tags = value.slice(0, 900); })} rows=${3} placeholder="Search phrases, separated by commas" aria-label="Tags" />
      <div class="spread">
        <span class=${"faint mono pk-nowrap" + (length > TAGS_MAX ? " pk-over" : "")}>${tags.length} ${tags.length === 1 ? "tag" : "tags"}, ${length} of ${TAGS_MAX} characters</span>
        <span class="faint">Tags matter little. Include common misspellings of your topic.</span>
      </div>
      ${length > TAGS_MAX && html`<div class="note cut">YouTube accepts ${TAGS_MAX} characters of tags. Remove a few.</div>`}
    <//>
    <${Card} title="Pinned comment" actions=${html`<${CopyButton} text=${pack.pinned} label="Copy comment" />`}>
      <${TextArea} value=${pack.pinned} onCommit=${(value) => edit((p) => { p.pinned = value.slice(0, 500); })} rows=${3} placeholder="One question that invites a specific answer" aria-label="Pinned comment" />
      <span class="faint">Post it from your own account as soon as the video is public, then pin it.</span>
    <//>
  </div>`;
}

// ---- AI disclosure -----------------------------------------------------------------

const QUESTIONS = [
  ["person", "Does it show a real person saying or doing something they did not say or do?"],
  ["footage", "Does it alter footage of a real event or a real place?"],
  ["scene", "Does it show a realistic-looking scene that did not actually happen?"],
];
const YES_NO = [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }];

function Disclosure({ pack, edit }) {
  const answers = pack.disclosure && typeof pack.disclosure === "object" ? pack.disclosure : {};
  const verdict = out.disclosureVerdict(answers);
  const answer = (key, value) => edit((p) => { p.disclosure = { ...(p.disclosure && typeof p.disclosure === "object" ? p.disclosure : {}), [key]: value }; });
  return html`<${Card} title="AI disclosure">
    <p class="muted">YouTube asks at upload whether the video contains altered or synthetic content that looks real. Three questions decide your answer.</p>
    <div class="pk-questions">${QUESTIONS.map(([key, question]) => html`<div class="pk-question" key=${key}>
      <span>${question}</span>
      <${Segmented} label=${question} value=${answers[key] || ""} options=${YES_NO} onChange=${(value) => answer(key, value)} />
    </div>`)}</div>
    ${verdict === "yes" && html`<div class="note hold" role="status"><b>Answer Yes to the altered content question in YouTube Studio.</b> YouTube then shows a label on the video. It can also add the label itself when realistic AI footage is not disclosed.</div>`}
    ${verdict === "no" && html`<div class="note go" role="status"><b>No disclosure is required for this video.</b> Answer No to the altered content question in YouTube Studio.</div>`}
    ${!verdict && html`<div class="note" role="status">Answer all three to see what to tell YouTube.</div>`}
    <p class="faint">Clearly unrealistic or animated visuals, AI-assisted scripts, thumbnails and titles do not need disclosure. The label alone does not change how a video is recommended or whether it can earn money.</p>
  <//>`;
}

// ---- upload checklist ----------------------------------------------------------------

function Checklist({ project, pack, edit }) {
  const verdict = out.disclosureVerdict(pack.disclosure);
  const sources = out.sourcesList(project);
  const inDescription = sources.filter((source) => pack.description.includes(source.url)).length;
  // What the studio can see for itself, shown beside the box as a hint. The creator still ticks it.
  const seen = {
    sources: sources.length ? { ok: inDescription === sources.length, text: inDescription + " of " + sources.length + " in the description" } : null,
    disclosure: { ok: !!verdict, text: verdict === "yes" ? "Your answer: Yes" : verdict === "no" ? "Your answer: No" : "Not answered in the helper yet" },
    promise: { ok: !!pack.title, text: pack.title ? "Title chosen" : "No title chosen yet" },
    endscreen: { ok: !!pack.pinned.trim(), text: pack.pinned.trim() ? "Comment written" : "No pinned comment written" },
  };
  const done = CHECKS.filter((check) => pack.checks[check.key]).length;
  const tick = (key, on) => edit((p) => { p.checks = { ...(p.checks || {}), [key]: on }; });
  return html`<${Card} title="Upload checklist" actions=${html`<span class=${"mono " + (done === CHECKS.length ? "" : "faint")}>${done} of ${CHECKS.length}</span>`}>
    <ul class="pk-checks">${CHECKS.map((check) => html`<li key=${check.key}>
      <${Check} checked=${!!pack.checks[check.key]} onChange=${(on) => tick(check.key, on)}>
        <b>${check.label}</b>
        <span class="pk-detail">${check.detail(project)}</span>
        ${seen[check.key] && html`<span class="pk-seen"><${Lamp} state=${seen[check.key].ok ? "go" : "hold"} /> ${seen[check.key].text}</span>`}
      <//>
    </li>`)}</ul>
    ${done === CHECKS.length && html`<div class="note go"><b>Ready to upload.</b> Come back here a couple of days after it goes live and enter the first numbers below.</div>`}
  <//>`;
}

// ---- exports ---------------------------------------------------------------------------

function Exports({ project }) {
  const now = () => getProject(project.id) || project;
  const files = [
    { name: "Upload sheet", what: "Title, alternates, thumbnail text, description, tags, pinned comment and your disclosure answer", suffix: "upload-sheet", ext: "txt", build: out.uploadSheet },
    { name: "Description", what: "Exactly what goes in the description box", suffix: "description", ext: "txt", build: out.descriptionText },
    { name: "Script", what: "Spoken words only: headings, notes and source tags removed", suffix: "script", ext: "txt", build: out.scriptText, empty: !project.script.text.trim() },
    { name: "Shot list", what: "One row per shot with prompts and links, for your editor", suffix: "shot-list", ext: "csv", build: out.shotListCsv, empty: !project.shots.list.length },
    { name: "Whole project", what: "Everything in this video as data, as a backup you keep", suffix: "project", ext: "json", build: out.projectJson },
  ];
  return html`<${Card} title="Take it with you" flush>
    <table class="table pk-exports">
      <tbody>${files.map((file) => html`<tr key=${file.suffix}>
        <td><b>${file.name}</b> <span class="faint mono">.${file.ext}</span><div class="muted">${file.empty ? "Nothing to export yet." : file.what}</div></td>
        <td class="num"><span class="row" style=${{ justifyContent: "flex-end" }}>
          ${!file.empty && html`<${CopyButton} text=${() => file.build(now())} />`}
          ${!file.empty && html`<${DownloadButton} filename=${out.fileName(project, file.suffix, file.ext)} data=${() => file.build(now())} />`}
        </span></td>
      </tr>`)}</tbody>
    </table>
  <//>`;
}

// ---- after it is live --------------------------------------------------------------------

// [key, label, unit, example]
const LONG_FIELDS = [
  ["days", "Days since it went live", "", "3"],
  ["views", "Views", "", "1200"],
  ["impressions", "Impressions", "", "24000"],
  ["ctr", "Click-through rate", "%", "4.8"],
  ["at30", "Still watching at 0:30", "%", "62"],
  ["apv", "Average percentage viewed", "%", "34"],
  ["subs", "Subscribers gained", "", "9"],
];
const SHORT_FIELDS = [
  ["days", "Days since it went live", "", "3"],
  ["views", "Views", "", "1200"],
  ["stayed", "Stayed to watch", "%", "74"],
  ["apv", "Average percentage viewed", "%", "88"],
  ["subs", "Subscribers gained", "", "9"],
];
const SMALL_IMPRESSIONS = 500;
const SMALL_VIEWS = 300;
const pct = (n) => (Math.round(n * 10) / 10) + "%";

/** A first reading of the numbers from fixed rules of thumb. Returns [{ state, text }]. */
export function readMetrics(format, metrics) {
  const m = metrics || {};
  const has = (key) => Number.isFinite(m[key]);
  const rows = [];
  if (format === "short") {
    if (has("views") && m.views < SMALL_VIEWS) rows.push({ state: "hold", text: "Too early to mean much. Under a few hundred views, each percentage moves with every handful of viewers. Read what follows as a hint and look again when it has been shown more." });
    if (has("stayed")) {
      if (m.stayed >= 70) rows.push({ state: "go", text: "The first frame is doing its job: " + pct(m.stayed) + " stayed to watch, inside the 70 to 90 percent that strong Shorts reach." });
      else if (m.stayed >= 60) rows.push({ state: "hold", text: pct(m.stayed) + " stayed to watch, just under the 70 percent mark. Tighten the first second: open on the picture and the premise, never on a greeting." });
      else rows.push({ state: "cut", text: "Most viewers swiped away: " + pct(m.stayed) + " stayed to watch against a mark of about 70. The premise has to be on screen and spoken inside the first 3 seconds. Rework the first frame and first line before anything else." });
    }
  } else {
    const small = has("impressions") ? m.impressions < SMALL_IMPRESSIONS : has("views") && m.views < 100;
    if (small) rows.push({ state: "hold", text: "Too early to mean much. Under a few hundred impressions, click-through and retention swing with every handful of viewers. Read what follows as a hint and look again when it has been shown more." });
    if (has("ctr") && has("at30")) {
      if (m.ctr < 4 && m.at30 >= 60) rows.push({ state: "hold", text: "Repackage. People who click stay (" + pct(m.at30) + " at 0:30), but few click (" + pct(m.ctr) + "). The video is fine: test a new title and thumbnail before you touch anything else." });
      else if (m.ctr >= 4 && m.at30 < 50) rows.push({ state: "cut", text: "Rewrite the opening. The package earns the click (" + pct(m.ctr) + "), then the first 30 seconds lose it (" + pct(m.at30) + " still watching). The first lines are not confirming the title's promise fast enough. Fix that in the next script." });
      else if (m.ctr < 4 && m.at30 < 50) rows.push({ state: "cut", text: "Both the package (" + pct(m.ctr) + " click-through) and the opening (" + pct(m.at30) + " at 0:30) are under the mark. Start with the opening on the next video: a stronger title would only send more people into the same drop." });
      else if (m.ctr >= 4 && m.at30 >= 60) rows.push({ state: "go", text: "Package and opening are both working (" + pct(m.ctr) + " click-through, " + pct(m.at30) + " at 0:30). Make the follow-up while this one is still being shown." });
      else rows.push({ state: "hold", text: "The opening is close: " + pct(m.at30) + " still watching at 0:30 against a mark of about 60. Cut anything before the first real claim." + (m.ctr < 4 ? " Click-through is low at " + pct(m.ctr) + ", so test a new title and thumbnail too." : "") });
    } else if (has("ctr")) rows.push(m.ctr < 4 ? { state: "hold", text: "Click-through is low at " + pct(m.ctr) + ". Add the 0:30 retention figure to see whether the package or the opening is the problem." } : { state: "go", text: "Click-through is healthy at " + pct(m.ctr) + ". Add the 0:30 retention figure to see whether the opening keeps those viewers." });
    else if (has("at30")) rows.push(m.at30 >= 60 ? { state: "go", text: pct(m.at30) + " still watching at 0:30 is at or above the mark of about 60. The opening delivers what the package promised." } : { state: m.at30 < 50 ? "cut" : "hold", text: pct(m.at30) + " still watching at 0:30, against a mark of about 60. The opening is not confirming the title's promise fast enough." });
    if (has("apv") && format === "explainer") {
      rows.push(m.apv >= 30 ? { state: "go", text: "Average percentage viewed is " + pct(m.apv) + ", solid for a 6 to 9 minute video." }
        : { state: "hold", text: "Average percentage viewed is " + pct(m.apv) + ", under the 30 percent that is solid for 6 to 9 minutes. Find the steepest drop on the retention graph and put a new question just before that point next time." });
    }
  }
  if (has("subs") && has("views") && m.views > 0) rows.push({ state: "", text: (Math.round((m.subs / m.views) * 10000) / 10) + " subscribers per 1,000 views. There is no fixed target: compare it across your own videos to see which series to continue." });
  return rows;
}

function AfterLive({ project, learn, claudeOff }) {
  const task = useTask("package:" + project.id + ":review");
  const short = project.format === "short";
  const fields = short ? SHORT_FIELDS : LONG_FIELDS;
  const metrics = learn.metrics && typeof learn.metrics === "object" ? learn.metrics : {};
  const entered = fields.filter(([key]) => key !== "days" && Number.isFinite(metrics[key])).length;
  const rows = readMetrics(project.format, metrics);

  const editLearn = (mutate) => updateProject(project.id, (draft) => { draft.learn = withDefaults(draft).learn; mutate(draft.learn); });
  const setMetric = (key, unit) => (value) => editLearn((l) => {
    const n = parseFloat(String(value).replace(/[,%\s]/g, ""));
    const next = { ...(l.metrics || {}) };
    if (Number.isFinite(n) && n >= 0) next[key] = unit === "%" ? Math.min(n, key === "apv" ? 400 : 100) : Math.round(n);
    else delete next[key];
    l.metrics = next;
  });
  const review = () => task.run("Reading the numbers", async ({ signal, onText }) => {
    const current = getProject(project.id);
    const l = withDefaults(current).learn;
    const named = {
      format: short ? "Short" : current.format, target_length: fmtClock(current.targetSec), days_live: l.metrics.days, views: l.metrics.views, impressions: l.metrics.impressions,
      click_through_rate_percent: l.metrics.ctr, still_watching_at_30s_percent: l.metrics.at30, stayed_to_watch_percent: l.metrics.stayed, average_percentage_viewed: l.metrics.apv,
      subscribers_gained: l.metrics.subs, title: current.pack.title || current.title, creator_notes: asText(l.notes, 1200) || undefined,
    };
    const result = await ask(postMortem({ channel: getState().channel, project: current, metrics: named }), { fresh: !!l.review, onText, signal });
    const text = asText(result.text, 8000).trim();
    if (!text) throw { code: "empty_completion", message: "The reply was empty.", source: "claude" };
    editLearn((draft) => { draft.review = text; draft.reviewAt = Date.now(); });
  });

  return html`<${Card} title="After it is live">
    <p class="muted">Give the video a couple of days, then copy these from YouTube Studio's analytics for this video. ${short ? "On a Short, stayed to watch is the viewed share of viewed against swiped away." : "Impressions and click-through rate are on the Reach tab, and the 0:30 figure is shown with the audience retention graph."} You get a first reading straight away, and Claude can go deeper.</p>
    <div class="pk-metrics">${fields.map(([key, label, unit, example]) => html`<${Field} key=${key} label=${label + (unit ? " (" + unit + ")" : "")}>
      <${TextInput} value=${Number.isFinite(metrics[key]) ? String(metrics[key]) : ""} onCommit=${setMetric(key, unit)} inputmode="decimal" placeholder=${"e.g. " + example} aria-label=${label} />
    <//>`)}</div>
    <${Field} label="What you noticed (optional)" hint="Comments that kept coming up, where the retention graph dips, what you would do differently.">
      <${TextArea} value=${learn.notes} onCommit=${(value) => editLearn((l) => { l.notes = value.slice(0, 1200); })} rows=${2} aria-label="What you noticed" />
    <//>

    ${rows.length > 0
      ? html`<div class="pk-helper"><h3>First reading</h3>
          <ul class="pk-findings">${rows.map((row, n) => html`<li key=${n}><${Lamp} state=${row.state} /><span>${row.text}</span></li>`)}</ul>
          <p class="faint">Rules of thumb for a small channel, not targets YouTube publishes.</p></div>`
      : html`<div class="note">Enter ${short ? "views and stayed to watch" : "impressions, click-through rate and the 0:30 figure"} to get a first reading.</div>`}

    <div class="row">
      <${Button} icon="search" disabled=${claudeOff || task.running || entered === 0} onClick=${review} title=${entered === 0 ? "Enter at least one number first" : claudeOff ? "Claude is not available in this view" : ""}>${learn.review ? "Ask Claude again" : "Ask Claude for a post-mortem"}<//>
      ${entered === 0 && html`<span class="faint">Enter at least one number first.</span>`}
      ${claudeOff && entered > 0 && html`<span class="faint">Claude is not available in this view.</span>`}
    </div>
    <${Thinking} task=${task} preview />
    <${TaskError} task=${task} onRetry=${review} />
    ${learn.review && !task.running && html`<div class="pk-helper">
      <div class="spread"><h3>Claude's post-mortem</h3><span class="row">${learn.reviewAt ? html`<span class="faint">${timeAgo(learn.reviewAt)}</span>` : null}<${CopyButton} text=${learn.review} /></span></div>
      <${Prose} text=${learn.review} />
    </div>`}
  <//>`;
}
