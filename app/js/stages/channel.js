// The channel bible: the one place the channel is defined. Every prompt the studio sends reads
// it, so ten minutes here is what makes ideas, scripts and pictures sound and look like one
// channel instead of a different one each time.
//
// Besides the fields in store.defaultChannel(), three working values are kept on the same saved
// document so they survive a reload: `interview` (the creator's answers), `draft` (Claude's
// proposal, not yet applied) and `ideas` (first-video ideas from the last draft).

import { html, useState } from "../vendor/preact-htm.js";
import { useStore, useTask, updateChannel, getState, createProject, openProject, confirmAction, toast, FORMATS } from "../lib/store.js";
import { ask, claudeErrorCopy } from "../lib/claude.js";
import { channelDraft } from "../lib/prompts.js";
import { asArray, asText, wordCount, timeAgo } from "../lib/format.js";
import { Button, Field, TextInput, TextArea, Select, Segmented, Card, Tag, Empty, Thinking, TaskError } from "../ui/kit.js";
import { useClaudeReady } from "../ui/parts.js";

const LANES = [
  { value: "informative", label: "Informative", title: "Explainers and answers" },
  { value: "comedic", label: "Comedic", title: "Sketches and bits" },
  { value: "mixed", label: "Mixed", title: "Both" },
];

// `used` is the one line under each field saying where the studio reads it.
const FIELDS = [
  { key: "name", label: "Channel name", max: 80, used: "Opens every prompt, so Claude knows whose channel it is writing for.", placeholder: "e.g. Small Print" },
  { key: "premise", label: "Premise", rows: 2, max: 300, used: "One sentence that could not describe anyone else's channel. Every idea is pitched against it.", placeholder: "e.g. The surprisingly recent reasons behind things everyone assumes are ancient." },
  { key: "audience", label: "Audience", rows: 2, max: 300, used: "One specific viewer. Ideas, hooks and titles are written for this person.", placeholder: "e.g. Curious adults who like a good pub fact and want the receipt for it." },
  { key: "tone", label: "Tone", rows: 2, max: 400, used: "What it sounds like. Shapes every script draft and title.", placeholder: "e.g. Dry, quick, a little conspiratorial. A friend who read the footnotes." },
  { key: "voiceSample", label: "Your voice sample", rows: 6, max: 1800, own: true, used: "A paragraph you wrote yourself. Script drafts and the Match my voice pass copy its rhythm, never its content. Claude cannot draft this one for you.", placeholder: "Paste something you wrote without trying: a long message, a post, a rant about something you care about." },
  { key: "style", label: "Visual style bible", rows: 5, max: 1200, used: "Added to every still and thumbnail prompt, and read by Claude when it plans shots. Medium, palette, light, framing, what is never shown.", placeholder: "e.g. Paper-cut collage with visible paper grain. Muted navy, brick red and cream, one bright accent per frame. Soft side light. No photographic realism." },
  { key: "characters", label: "Recurring characters and world", rows: 4, max: 1500, optional: true, used: "Described once here, then read by idea, script and shot prompts. Original characters only.", placeholder: "Optional. Who appears again and again, what they want, how they talk, where it happens." },
  { key: "never", label: "Never", rows: 3, max: 600, used: "What this channel does not do. Claude is told to avoid it in every idea and script.", placeholder: "e.g. No real people on screen. No footage presented as real. No punching down." },
];
const DRAFTED = ["name", "premise", "audience", "tone", "lane", "style", "characters", "never"];
const LABELS = { ...Object.fromEntries(FIELDS.map((field) => [field.key, field.label])), lane: "Lane" };
const laneLabel = (lane) => (LANES.find((option) => option.value === lane) || LANES[2]).label;

const filled = (channel, key) => (key === "lane" ? channel.lane && channel.lane !== "mixed" : String(channel[key] || "").trim() !== "");
const shown = (key, value) => (key === "lane" ? laneLabel(value) : String(value || ""));

const HOUSE_RULES = [
  ["Write it and voice it yourself.", "Claude drafts, checks and edits. The point of view, the jokes and the final wording are yours."],
  ["Original characters only.", "No real people's faces or voices, no existing franchises, no brands."],
  ["Facts only from sources you have opened.", "Scripts are written from the claims table, and a claim counts once you have read its source."],
  ["Disclose realistic AI scenes.", "If a viewer could take a generated scene for real footage, answer Yes to YouTube's altered content question. Stylised or animated pictures do not need it."],
  ["Vary the outcome in recurring comedy.", "A format that ends the same way every time reads as a template, to viewers and to YouTube."],
  ["Keep your drafts and project files.", "They are the evidence that the writing and the creative choices are your own work."],
];

export function ChannelView() {
  const channel = useStore((s) => s.channel);
  const claude = useClaudeReady();
  const task = useTask("channel:bible:draft");
  const [asking, setAsking] = useState(false);

  const needed = FIELDS.filter((field) => !field.optional);
  const missing = needed.filter((field) => !filled(channel, field.key));
  const empty = missing.length === needed.length && !filled(channel, "characters");
  const draft = channel.draft && typeof channel.draft === "object" ? channel.draft : null;
  const ideas = asArray(channel.ideas).filter((idea) => typeof idea === "string" && idea.trim());
  const set = (key) => (value) => updateChannel({ [key]: value });

  const runDraft = (answers, fresh) => task.run("Drafting your channel bible", async ({ signal }) => {
    updateChannel({ interview: answers });
    const result = await ask(channelDraft(answersText(answers, getState().channel)), { json: true, fresh, signal });
    const next = readDraft(result.data);
    if (!next) throw { code: "invalid_json", message: "The draft came back without a premise or a style.", source: "claude" };
    updateChannel({ draft: next.draft, ideas: next.ideas });
    setAsking(false);
  });

  return html`<div class="page bible">
    <header class="page-head">
      <div class="titles">
        <div class="eyebrow">Studio</div>
        <h1>Channel bible</h1>
        <p class="lede">Define the channel once. Every idea, script, shot list and image prompt reads this page, which is what keeps video ten sounding and looking like video one.</p>
      </div>
      <div class="actions">
        <${Button} icon="edit" disabled=${claude.off || task.running} onClick=${() => setAsking(true)}>${draft || !empty ? "Draft again with Claude" : "Draft it with Claude"}<//>
      </div>
    </header>

    <div class="cb-status" role="status">
      <div class="steps" aria-hidden="true">${needed.map((field) => html`<i class=${filled(channel, field.key) ? "done" : ""}></i>`)}</div>
      <span>${missing.length === 0 ? html`<b>Complete.</b> All ${needed.length} parts are filled in.`
        : html`<b>${needed.length - missing.length} of ${needed.length} filled.</b> Still to write: ${missing.map((field) => field.label.toLowerCase()).join(", ")}.`}</span>
      ${channel.updatedAt > 0 && html`<span class="faint">Edited ${timeAgo(channel.updatedAt)}</span>`}
    </div>

    <${Thinking} task=${task} />
    <${TaskError} task=${task} onRetry=${() => runDraft(getState().channel.interview || {}, true)} />
    ${claude.off && !task.error && html`<${ClaudeOff} />`}

    ${empty && !asking && !draft && !task.running && html`<${Empty} title="Start with five questions"
        action=${html`<${Button} kind="go" disabled=${claude.off} onClick=${() => setAsking(true)}>Answer five questions<//>`}>
      Answer them in your own words and Claude proposes a premise, an audience, a tone and a visual style an image model can hold from video to video. You approve it field by field. Or skip this and fill in the fields below by hand.
    <//>`}

    ${asking && !task.running && html`<${Interview} channel=${channel} off=${claude.off} onCancel=${() => setAsking(false)} onSubmit=${(answers) => runDraft(answers, !!draft)} />`}

    ${draft && !task.running && html`<${DraftPreview} channel=${channel} draft=${draft} />`}

    <div class="split">
      <${Card} title="The bible">
        <${Field} label="Channel name" hint=${FIELDS[0].used}>
          <${TextInput} value=${channel.name} onCommit=${set("name")} placeholder=${FIELDS[0].placeholder} maxlength="80" aria-label="Channel name" />
        <//>
        <${Field} label="Lane" hint="Tells Claude whether to pitch explainers, comedy or both.">
          <${Segmented} label="Lane" value=${channel.lane || "mixed"} options=${LANES} onChange=${set("lane")} />
        <//>
        ${FIELDS.slice(1).map((field) => html`<${Field} key=${field.key} label=${field.label + (field.optional ? " (optional)" : "")} hint=${field.used}>
          <${TextArea} value=${channel[field.key]} onCommit=${set(field.key)} rows=${field.rows} placeholder=${field.placeholder} maxlength=${field.max} aria-label=${field.label} />
          ${field.key === "style" && wordCount(channel.style) > 110 && html`<div class="note hold">This is ${wordCount(channel.style)} words. It rides along on every image prompt, so a shorter style holds better. Aim for under about 80.</div>`}
        <//>`)}
      <//>

      <div class="stack">
        ${ideas.length > 0 && html`<${FirstVideos} ideas=${ideas} lane=${channel.lane} />`}
        <${Card} title="House rules">
          <p class="muted" style=${{ fontSize: "13px" }}>The studio is built around six rules. They keep the channel yours, and they keep it on the right side of YouTube's policies on AI and repetitive content.</p>
          <ol class="cb-rules">${HOUSE_RULES.map(([rule, why]) => html`<li><b>${rule}</b> <span class="muted">${why}</span></li>`)}</ol>
        <//>
      </div>
    </div>
  </div>`;
}

/** Why drafting is off, in the same words the studio uses for a failed Claude call. */
function ClaudeOff() {
  const reason = useStore((s) => s.claude.reason);
  const copy = claudeErrorCopy({ code: reason || "unavailable" });
  return html`<div class="note hold" role="status"><b>${copy.title}.</b> ${copy.body} Drafting is off until then, and every field below can still be filled in by hand.</div>`;
}

// ---- the interview -------------------------------------------------------------

function Interview({ channel, off, onCancel, onSubmit }) {
  const saved = channel.interview && typeof channel.interview === "object" ? channel.interview : {};
  const [answers, setAnswers] = useState({
    know: asText(saved.know, 1500), who: asText(saved.who, 400), lane: LANES.some((l) => l.value === saved.lane) ? saved.lane : channel.lane || "mixed",
    look: asText(saved.look, 800), never: asText(saved.never, 400),
  });
  const put = (key) => (event) => setAnswers({ ...answers, [key]: event.target.value });
  const ready = answers.know.trim().length > 0;
  const submit = (event) => { event.preventDefault(); if (ready && !off) onSubmit({ ...answers }); };
  return html`<${Card} title="Five questions">
    <form class="stack" onSubmit=${submit}>
      <p class="muted">Rough answers are fine. Claude turns them into a draft, and nothing reaches your bible until you apply it.</p>
      <${Field} label="1. What do you know or love enough to make fifty videos about?" hint="Subjects, obsessions, a job, a place, a kind of joke. The more particular, the better the premise.">
        <textarea class="textarea" rows="3" maxlength="1500" value=${answers.know} onInput=${put("know")} aria-label="What do you know or love enough to make fifty videos about?" placeholder="e.g. The history of everyday objects. I collect old manuals and I like finding out a tradition is younger than my gran."></textarea>
      <//>
      <div class="grid2">
        <${Field} label="2. Who is it for?" hint="Picture one person who would watch every upload.">
          <input class="input" maxlength="400" value=${answers.who} onInput=${put("who")} aria-label="Who is it for?" placeholder="e.g. People who read the plaque at the museum" />
        <//>
        <${Field} label="3. Informative, funny or both?">
          <${Segmented} label="Informative, funny or both?" value=${answers.lane} options=${[{ value: "informative", label: "Informative" }, { value: "comedic", label: "Funny" }, { value: "mixed", label: "Both" }]} onChange=${(lane) => setAnswers({ ...answers, lane })} />
        <//>
      </div>
      <${Field} label="4. How should it look?" hint="Hand-drawn, paper-cut, claymation, a film whose look you like. Describe it loosely.">
        <textarea class="textarea" rows="2" maxlength="800" value=${answers.look} onInput=${put("look")} aria-label="How should it look?" placeholder="e.g. Like cut paper on a desk, warm lamp light, nothing that looks like a photo"></textarea>
      <//>
      <${Field} label="5. Anything off limits?" hint="Topics, tones or kinds of picture you do not want on the channel.">
        <input class="input" maxlength="400" value=${answers.never} onInput=${put("never")} aria-label="Anything off limits?" placeholder="e.g. No real people, no politics, nothing gory" />
      <//>
      <div class="row">
        <${Button} kind="go" type="submit" disabled=${!ready || off}>Draft my channel bible<//>
        <${Button} kind="ghost" onClick=${onCancel}>Cancel<//>
        ${!ready && html`<span class="faint">Answer the first question to continue.</span>`}
      </div>
    </form>
  <//>`;
}

/** The creator's answers as plain text for the prompt, with anything they already decided. */
function answersText(answers, channel) {
  const laneWords = { informative: "Informative", comedic: "Funny", mixed: "Both informative and funny" };
  const decided = FIELDS.filter((field) => !field.own && filled(channel, field.key)).map((field) => field.label + ": " + String(channel[field.key]).trim().slice(0, 400));
  return [
    "What I know or love enough to make fifty videos about: " + (answers.know || "").trim(),
    "Who it is for: " + ((answers.who || "").trim() || "(not sure yet)"),
    "Informative, funny or both: " + (laneWords[answers.lane] || laneWords.mixed),
    "How it should look: " + ((answers.look || "").trim() || "(no preference yet)"),
    "Off limits: " + ((answers.never || "").trim() || "(nothing named)"),
    decided.length ? "Already written in my channel bible. Build on these and do not contradict them:\n" + decided.join("\n") : "",
  ].filter(Boolean).join("\n");
}

/** Claude's reply, checked field by field. Returns null when there is nothing usable in it. */
function readDraft(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const text = (key, max) => asText(typeof data[key] === "string" ? data[key] : "", max).trim();
  const lane = LANES.some((option) => option.value === data.lane) ? data.lane : "mixed";
  const draft = { at: Date.now(), name: text("name", 80), premise: text("premise", 300), audience: text("audience", 300), tone: text("tone", 400), lane, style: text("style", 1200), characters: text("characters", 1500), never: text("never", 600) };
  if (!draft.premise && !draft.style) return null;
  const ideas = asArray(data.first_videos).filter((idea) => typeof idea === "string").map((idea) => asText(idea, 200).trim()).filter(Boolean).slice(0, 5);
  return { draft, ideas };
}

// ---- the draft, applied field by field ---------------------------------------------

function DraftPreview({ channel, draft }) {
  const rows = DRAFTED.filter((key) => (key === "lane" ? true : String(draft[key] || "").trim()));
  const same = (key) => String(channel[key] || "").trim() === String(draft[key] || "").trim();
  const waiting = rows.filter((key) => !same(key));

  const applyOne = async (key) => {
    if (filled(channel, key) && !same(key)) {
      const ok = await confirmAction({ title: "Replace your " + LABELS[key].toLowerCase() + "?", body: "You have: “" + shown(key, channel[key]).slice(0, 260) + "”. Claude's draft will take its place.", confirm: "Replace" });
      if (!ok) return;
    }
    updateChannel({ [key]: draft[key] });
  };
  const applyAll = async () => {
    const current = getState().channel;
    const open = waiting.filter((key) => !filled(current, key));
    const taken = waiting.filter((key) => filled(current, key));
    const patch = Object.fromEntries(open.map((key) => [key, draft[key]]));
    let replaced = 0;
    if (taken.length) {
      const names = taken.map((key) => LABELS[key].toLowerCase()).join(", ");
      const ok = await confirmAction({ title: "Replace what you already wrote?", body: (open.length ? "The empty fields will be filled either way. " : "") + "You have already filled in: " + names + ". Replace " + (taken.length === 1 ? "it" : "them") + " with Claude's draft too?", confirm: taken.length === 1 ? "Replace it" : "Replace them" });
      if (ok) { for (const key of taken) patch[key] = draft[key]; replaced = taken.length; }
    }
    if (Object.keys(patch).length) updateChannel(patch);
    const kept = taken.length - replaced;
    toast(Object.keys(patch).length ? "Applied " + Object.keys(patch).length + (Object.keys(patch).length === 1 ? " field" : " fields") + (kept ? ". Kept your own " + (kept === 1 ? "wording for 1 field." : "wording for " + kept + " fields.") : ".") : "Nothing was changed.", Object.keys(patch).length ? "go" : "hold");
  };
  const discard = () => updateChannel({ draft: null });

  return html`<${Card} title="Claude's draft" actions=${html`<span class="row">
      ${waiting.length > 0 && html`<${Button} kind="go" size="small" icon="check" onClick=${applyAll}>Apply all<//>`}
      <${Button} kind="ghost" size="small" onClick=${discard}>${waiting.length ? "Discard draft" : "Done"}<//>
    </span>`}>
    <p class="muted">${waiting.length
      ? "A proposal, not a decision. Apply the parts you like, then edit them below until they sound like you. Fields you already filled are never replaced without asking."
      : "Everything in this draft is in your bible now. Edit it below until it sounds like you, then add your voice sample."}</p>
    <div class="cb-draft">
      ${rows.map((key) => html`<div class="cb-draft-row" key=${key}>
        <div class="label">${LABELS[key]}</div>
        <div class="cb-draft-text">
          <div>${shown(key, draft[key])}</div>
          ${filled(channel, key) && !same(key) && html`<div class="cb-yours"><span class="faint">Yours now:</span> ${shown(key, channel[key]).slice(0, 220)}${shown(key, channel[key]).length > 220 ? "…" : ""}</div>`}
        </div>
        <div class="cb-draft-act">${same(key)
          ? html`<${Tag} kind="go">Applied<//>`
          : html`<${Button} size="small" onClick=${() => applyOne(key)} title=${"Use this " + LABELS[key].toLowerCase()}>${filled(channel, key) ? "Replace mine" : "Apply"}<//>`}</div>
      </div>`)}
    </div>
  <//>`;
}

// ---- first videos --------------------------------------------------------------------

function FirstVideos({ ideas, lane }) {
  const [format, setFormat] = useState(lane === "comedic" ? "sketch" : "explainer");
  const start = (idea) => {
    const id = createProject({ format, seed: idea });
    openProject(id, "idea");
  };
  return html`<${Card} title="First videos">
    <p class="muted" style=${{ fontSize: "13px" }}>Five ideas from the last draft. Starting one opens the Idea stage with it as the seed, where Claude pitches angles before you commit.</p>
    <${Field} label="Start as">
      <${Select} value=${format} onChange=${setFormat} aria-label="Format for a new video" options=${Object.entries(FORMATS).map(([value, f]) => ({ value, label: f.label }))} />
    <//>
    <ul class="cb-ideas">${ideas.map((idea, n) => html`<li key=${n}>
      <span>${idea}</span>
      <${Button} size="small" icon="plus" onClick=${() => start(idea)} title=${"Start a video about: " + idea}>Start<//>
    </li>`)}</ul>
  <//>`;
}
