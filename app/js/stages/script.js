// Stage 03, Script. An outline, a streamed first draft, focused rewrite passes, alternative
// openings and a last review, around a plain-text editor the creator owns.
//
// One rule holds everywhere in this file: a button never destroys what the creator typed. Every
// programmatic change to the script goes through replaceScript(), which first keeps the text
// being replaced as a version that can be restored.

import { html, useState, useMemo, useRef } from "../vendor/preact-htm.js";
import { useStore, getProject, updateProject, useTask, confirmAction, openProject, toast } from "../lib/store.js";
import { ask } from "../lib/claude.js";
import { scriptOutline, scriptDraft, scriptPass, PASS_LABELS, hookOptions, scriptReview } from "../lib/prompts.js";
import { fmtClock, fmtCredits, timeAgo, isHeading, spokenText, wordCount, scriptSections, asArray, asText, asNumber, clamp, sum } from "../lib/format.js";
import { Button, IconButton, TextInput, TextArea, Card, Empty, Tag, Lamp, Thinking, TaskError, CopyButton, DownloadButton, SpeakButton } from "../ui/kit.js";
import { StageHead, NextStage, useClaudeReady, Needs } from "../ui/parts.js";

const KEEP_VERSIONS = 5;
const ISSUE = {
  unsupported: { label: "Unsupported", kind: "cut" }, hook: { label: "Opening", kind: "hold" }, slow: { label: "Slow", kind: "hold" },
  unclear: { label: "Unclear", kind: "hold" }, policy: { label: "Policy", kind: "cut" }, comedy: { label: "Comedy", kind: "hold" },
};

/** Text from a reply: strings and numbers only (an object or array where text belongs becomes ""). */
const str = (value, max) => (typeof value === "string" || typeof value === "number" ? asText(value, max).trim() : "");
const norm = (text) => String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const cleanScript = (text) => String(text || "").replace(/^\s*```[a-z]*[ \t]*\n/i, "").replace(/\n```\s*$/, "").trim();
const signature = (text) => String(text || "").length + ":" + wordCount(text);
const fileSlug = (title) => String(title || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "script";
const duration = (seconds) => { const s = Math.round(Math.abs(seconds)); return s < 60 ? s + (s === 1 ? " second" : " seconds") : fmtClock(s); };

/** Scrolls a result that has just arrived into view, once it has been drawn. */
const reveal = (id) => setTimeout(() => { const el = document.getElementById(id); if (el) el.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, 80);

/** Replaces the script, keeping the text it replaces as the newest version. */
function replaceScript(projectId, text, label) {
  updateProject(projectId, (draft) => {
    const script = draft.script;
    const old = String(script.text || "");
    if (old === text) return;
    if (old.trim()) script.versions = [{ at: Date.now(), label, text: old }, ...asArray(script.versions)].slice(0, KEEP_VERSIONS);
    script.text = text;
    script.rev = (script.rev || 0) + 1; // remounts the editor so it shows the new text
  });
}
function restoreVersion(projectId, at) {
  updateProject(projectId, (draft) => {
    const script = draft.script;
    const versions = asArray(script.versions);
    const version = versions.find((v) => v.at === at);
    if (!version) return;
    const rest = versions.filter((v) => v.at !== at);
    const old = String(script.text || "");
    script.versions = (old.trim() && old !== version.text ? [{ at: Date.now(), label: "Before restoring", text: old }, ...rest] : rest).slice(0, KEEP_VERSIONS);
    script.text = version.text;
    script.rev = (script.rev || 0) + 1;
  });
}

/** The script with its first section's words swapped for a new opening. */
function withOpening(script, opening) {
  const text = String(script || "");
  if (!text.trim()) return "## Hook\n" + opening;
  const rows = text.split("\n");
  const heads = rows.map((row, index) => (isHeading(row) ? index : -1)).filter((index) => index >= 0);
  const first = rows.findIndex((row) => row.trim());
  let from;
  let to;
  if (heads.length && heads[0] <= first) { from = heads[0] + 1; to = heads.length > 1 ? heads[1] : rows.length; }  // starts with a heading
  else if (heads.length) { from = 0; to = heads[0]; }                                                             // words before the first heading
  else { from = first; to = rows.findIndex((row, index) => index > first && !row.trim()); if (to < 0) to = rows.length; } // no headings: first paragraph
  const tail = rows.slice(to);
  return [...rows.slice(0, from), opening, ...(tail.length ? ["", ...tail.slice(tail[0].trim() ? 0 : 1)] : [])].join("\n");
}

function cleanOutline(data) {
  const item = data && typeof data === "object" && !Array.isArray(data) ? data : {};
  const beats = (Array.isArray(data) ? data : asArray(item.beats)).slice(0, 14).map((beat) => ({
    title: str(beat && beat.title, 120),
    purpose: str(beat && beat.purpose, 400),
    seconds: clamp(Math.round(asNumber(beat && beat.seconds, 0)), 0, 3600),
    points: asArray(beat && beat.points).slice(0, 10).map((point) => str(point, 300)).filter(Boolean),
  })).filter((beat) => beat.title || beat.purpose);
  return { beats, missing: asArray(item.missing).slice(0, 10).map((line) => str(line, 300)).filter(Boolean) };
}

/** Everything the side panel shows, measured from the text. */
function measure(text, wpm, claims) {
  const words = wordCount(spokenText(text));
  const inUse = asArray(claims).filter((claim) => claim.use);
  const cited = new Set([...text.matchAll(/\[C(\d+)\]/g)].map((match) => Number(match[1])));
  return {
    words,
    seconds: (words / Math.max(60, wpm)) * 60,
    sections: scriptSections(text, wpm),
    inUse,
    cited,
    unknown: [...cited].filter((n) => n < 1 || n > inUse.length).sort((a, b) => a - b),
    uncited: inUse.map((claim, index) => ({ claim, n: index + 1 })).filter((row) => !cited.has(row.n)),
    needs: [...text.matchAll(/\[NEEDS SOURCE:?\s*([^\]]*)\]/gi)].map((match) => match[1].trim() || "no detail given"),
    jokes: [...text.matchAll(/\[JOKE:?\s*([^\]]*)\]/gi)].map((match) => match[1].trim() || "your line here"),
  };
}

export function ScriptStage({ project }) {
  const channel = useStore((s) => s.channel);
  const wpm = useStore((s) => s.settings.wpm) || 150;
  const voice = useStore((s) => s.settings.ttsVoice);
  const claude = useClaudeReady();
  const key = "script:" + project.id + ":";
  const outline = useTask(key + "outline");
  const draft = useTask(key + "draft");
  const pass = useTask(key + "pass");
  const hooks = useTask(key + "hooks");
  const review = useTask(key + "review");
  const lastPass = useRef({ kind: "tighten", instruction: "" });
  const [custom, setCustom] = useState("");
  const [outlineOpen, setOutlineOpen] = useState(null); // null: open until a script exists

  const script = project.script;
  const text = String(script.text || "");
  const sketch = project.format === "sketch";
  const beats = asArray(script.outline);
  const stats = useMemo(() => measure(text, wpm, project.research.claims), [text, wpm, project.research.claims]);
  const noText = !text.trim();
  const replacing = draft.running || pass.running;
  const why = claude.off ? "Claude is not available in this view." : claude.waiting ? "Connecting to Claude." : "";
  const needsText = why || (noText ? "Write or draft a script first." : "");
  const current = () => String((getProject(project.id) || project).script.text || "");

  const makeOutline = async () => {
    const now = getProject(project.id);
    if (!now) return;
    if (asArray(now.script.outline).length && !(await confirmAction({ title: "Plan the beats again?", body: "The outline on this page is replaced, including any beats you edited. Your script is not touched.", confirm: "Replace outline" }))) return;
    setOutlineOpen(true);
    await outline.run("Planning the beats", async ({ signal }) => {
      const base = getProject(project.id);
      const result = await ask(scriptOutline({ channel, project: base }), { json: true, fresh: asArray(base.script.outline).length > 0, signal });
      const next = cleanOutline(result.data);
      if (!next.beats.length) throw { code: "invalid_json", message: "The reply held no beats.", source: "claude" };
      updateProject(project.id, (d) => { d.script.outline = next.beats; d.script.missing = next.missing; });
    });
  };

  const writeDraft = async () => {
    const now = getProject(project.id);
    if (!now) return;
    if (String(now.script.text || "").trim() && !(await confirmAction({ title: "Write a new draft?", body: "Claude writes the script again from the outline. Your current script moves to Earlier versions, where you can bring it back.", confirm: "Write new draft" }))) return;
    await draft.run("Writing the draft", async ({ signal, onText }) => {
      const base = getProject(project.id);
      const result = await ask(scriptDraft({ channel, project: base }), { onText, signal, fresh: !!String(base.script.text || "").trim() });
      const next = cleanScript(result.text);
      if (wordCount(next) < 5) throw { code: "empty_completion", message: "The draft came back empty.", source: "claude" };
      replaceScript(project.id, next, "Before the new draft");
      setOutlineOpen(null); // the outline folds away once there is a script to work on
      if (result.truncated) toast("The draft was cut off before the end. Finish the last section by hand, or write it again.", "hold");
    });
  };

  const runPass = (kind, instruction = "") => {
    lastPass.current = { kind, instruction };
    const label = kind ? PASS_LABELS[kind] : "Custom pass";
    return pass.run(label, async ({ signal, onText }) => {
      const base = getProject(project.id);
      const before = String((base && base.script.text) || "");
      if (!before.trim()) return;
      const result = await ask(scriptPass({ channel, project: base, kind, instruction }), { onText, signal, fresh: true });
      const next = cleanScript(result.text);
      if (wordCount(next) < 5) throw { code: "empty_completion", message: "The rewrite came back empty.", source: "claude" };
      if (result.truncated) { toast("The rewrite was cut off before the end, so your script was left as it was.", "hold"); return; }
      replaceScript(project.id, next, "Before: " + label);
      const change = wordCount(spokenText(next)) - wordCount(spokenText(before));
      toast(label + " applied" + (change ? ", " + Math.abs(change) + " words " + (change < 0 ? "shorter" : "longer") : "") + ". The earlier version is kept below.");
      if (!kind) setCustom("");
    });
  };
  const retryPass = () => runPass(lastPass.current.kind, lastPass.current.instruction);

  const getHooks = () => hooks.run("Writing five openings", async ({ signal }) => {
    const base = getProject(project.id);
    const result = await ask(hookOptions({ channel, project: base }), { json: true, fresh: asArray(base.script.hooks).length > 0, signal });
    const list = (Array.isArray(result.data) ? result.data : asArray(result.data && result.data.hooks)).slice(0, 8)
      .map((hook) => ({ device: str(hook && hook.device, 60), text: str(typeof hook === "string" ? hook : hook && hook.text, 700) })).filter((hook) => hook.text);
    if (!list.length) throw { code: "invalid_json", message: "The reply held no openings.", source: "claude" };
    updateProject(project.id, (d) => { d.script.hooks = list; });
    reveal("script-hooks");
  });
  const applyHook = (hook) => {
    replaceScript(project.id, withOpening(current(), hook.text), "Before the new opening");
    toast("Opening replaced. The earlier version is kept below.");
  };

  const getReview = () => review.run("Reviewing the script", async ({ signal }) => {
    const base = getProject(project.id);
    const reviewed = String(base.script.text || "");
    const result = await ask(scriptReview({ channel, project: base }), { json: true, fresh: !!base.script.review, signal });
    const data = result.data && typeof result.data === "object" && !Array.isArray(result.data) ? result.data : {};
    const score = (value) => clamp(Math.round(asNumber(value, 0)), 0, 5);
    const scores = data.scores && typeof data.scores === "object" ? data.scores : {};
    const issues = asArray(data.issues).slice(0, 20).map((issue) => ({
      kind: ISSUE[String(issue && issue.kind)] ? String(issue.kind) : "unclear",
      quote: str(issue && issue.quote, 500), problem: str(issue && issue.problem, 600), fix: str(issue && issue.fix, 600),
    })).filter((issue) => issue.problem || issue.fix);
    const verdict = str(data.verdict, 500);
    if (!verdict && !issues.length) throw { code: "invalid_json", message: "The reply held no review.", source: "claude" };
    updateProject(project.id, (d) => { d.script.review = { verdict, scores: { hook: score(scores.hook), clarity: score(scores.clarity), payoff: score(scores.payoff) }, issues, at: Date.now(), sig: signature(reviewed) }; });
    reveal("script-review");
  });

  const showInScript = (quote) => {
    const area = document.getElementById("script-text");
    const at = area ? area.value.indexOf(quote) : -1;
    if (at < 0) { toast("That line is no longer in the script.", "hold"); return; }
    area.focus();
    area.setSelectionRange(at, at + quote.length);
    area.scrollTop = Math.max(0, (at / Math.max(1, area.value.length)) * area.scrollHeight - area.clientHeight / 2);
    area.scrollIntoView({ block: "center", behavior: "smooth" });
  };

  const passes = ["tighten", "retention", "simplify", ...(channel.voiceSample ? ["voice"] : []), ...(sketch ? ["punchup"] : [])];
  const targetWords = Math.round((project.targetSec / 60) * 150);
  const ready = stats.words >= targetWords * 0.6;
  const showOutline = outlineOpen === null ? noText : outlineOpen;
  const rows = clamp(Math.ceil(text.length / 64) + stats.sections.length * 2 + 2, 16, 40);
  const hint = !ready
    ? "Still missing: a script of at least " + fmtCredits(Math.round(targetWords * 0.6)) + " spoken words. You have " + fmtCredits(stats.words) + "."
    : stats.needs.length || stats.unknown.length ? (stats.needs.length + stats.unknown.length) + " lines still need a source. You can plan shots now and fix them before recording."
    : "Next, decide what each line looks like.";

  return html`<div class="page wide">
    <${StageHead} stage="script" project=${project} lede=${sketch ? "Write the scene from the premise: who, where and the one unusual thing in two lines, then the game three times." : ""} actions=${html`
      <${Button} kind=${!beats.length && noText ? "go" : ""} icon="list" disabled=${!!why || draft.running} busy=${outline.running} title=${why} onClick=${makeOutline}>${beats.length ? "New outline" : "Outline"}<//>
      <${Button} kind=${noText && beats.length ? "go" : ""} icon="edit" disabled=${!!why || outline.running || pass.running} busy=${draft.running} title=${why} onClick=${writeDraft}>${noText ? "Write draft" : "New draft"}<//>
    `} />

    ${claude.off && html`<div class="note hold"><b>Claude is not available in this view.</b> Drafting, passes and review are switched off. The editor, the timings and the source checks still work.</div>`}
    ${!sketch && stats.inUse.length === 0 && html`<${Needs} action=${html`<${Button} size="small" onClick=${() => openProject(project.id, "research")}>Open Research<//>`}>
      No claims are in use. A draft has nothing to write from and will mark every fact as needing a source.
    <//>`}
    ${sketch && !project.research.premise && html`<${Needs} action=${html`<${Button} size="small" onClick=${() => openProject(project.id, "research")}>Open the premise lab<//>`}>
      There is no premise yet. Build the engine of the sketch first so the draft has a game to play.
    <//>`}

    <div class="split write-split script-split">
      <div class="stack">
        <${Thinking} task=${outline} />
        <${TaskError} task=${outline} onRetry=${makeOutline} />

        ${noText && !beats.length && !replacing && !outline.running && html`<${Empty} title="No script yet">
          Outline plans the beats and their timing from ${sketch ? "your premise" : "the claims you kept"}. Write draft turns that plan into a first draft for you to rewrite in your own voice. You can also skip both and type or paste your script into the editor below.
        <//>`}

        ${beats.length > 0 && html`<${OutlineCard} project=${project} beats=${beats} open=${showOutline} onToggle=${() => setOutlineOpen(!showOutline)} />`}

        <${Thinking} task=${draft} preview />
        <${TaskError} task=${draft} onRetry=${writeDraft} />

        <${Card} title="Script" actions=${html`
          <${SpeakButton} text=${() => spokenText(current())} voice=${voice} label="Table read" />
          <${CopyButton} text=${current} />
          <${CopyButton} text=${() => spokenText(current())} label="Copy clean" />
          <${DownloadButton} filename=${fileSlug(project.title) + "-script.txt"} data=${current} />
        `}>
          <div class="toolbar">
            <div class="tool-group" role="group" aria-label="Rewrite passes">
              <span class="label">One pass at a time</span>
              <div class="row">
                ${passes.map((kind) => html`<${Button} key=${kind} size="small" disabled=${!!needsText || replacing} title=${needsText} onClick=${() => runPass(kind)}>${PASS_LABELS[kind]}<//>`)}
              </div>
            </div>
            <div class="tool-group" role="group" aria-label="Second opinion">
              <span class="label">Second opinion</span>
              <div class="row">
                <${Button} size="small" icon="bolt" disabled=${!!needsText || replacing} busy=${hooks.running} title=${needsText} onClick=${getHooks}>Hook options<//>
                <${Button} size="small" icon="eye" disabled=${!!needsText || replacing} busy=${review.running} title=${needsText} onClick=${getReview}>Review<//>
              </div>
            </div>
          </div>
          <div class="custom-pass">
            <input class="input" aria-label="Describe one change for Claude to make" placeholder="Or describe one change, e.g. make the ending land harder" value=${custom} maxlength="600" disabled=${!!why}
              onInput=${(event) => setCustom(event.target.value)} onKeyDown=${(event) => { if (event.key === "Enter" && custom.trim() && !needsText && !replacing) runPass("", custom.trim()); }} />
            <${Button} size="small" disabled=${!!needsText || replacing || !custom.trim()} title=${needsText} onClick=${() => runPass("", custom.trim())}>Run this pass<//>
          </div>

          <${Thinking} task=${pass} preview />
          <${TaskError} task=${pass} onRetry=${retryPass} />
          <${Thinking} task=${hooks} />
          <${TaskError} task=${hooks} onRetry=${getHooks} />
          <${Thinking} task=${review} />
          <${TaskError} task=${review} onRetry=${getReview} />

          <${TextArea} key=${"script-" + (script.rev || 0)} id="script-text" kind="script" rows=${rows} value=${text} readOnly=${replacing} aria-label="Script" spellcheck="true"
            placeholder=${"## Hook\nThe first thing you say.\n\n## Next section\nStart each section with a line beginning ## and put [visual notes] in square brackets."}
            onCommit=${(value) => updateProject(project.id, (d) => { d.script.text = value; })} />
          <p class="faint editor-help">Lines starting with ## are section headings. [Square brackets] hold visual notes and source tags. Neither is read aloud or counted.</p>
        <//>

        ${asArray(script.hooks).length > 0 && html`<div id="script-hooks"><${Card} title="Opening options" actions=${html`<${IconButton} icon="x" label="Dismiss the opening options" onClick=${() => updateProject(project.id, (d) => { d.script.hooks = []; })} />`}>
          <p class="muted">Choosing one replaces the words of your first section. The current version is kept.</p>
          <ol class="hook-list">${script.hooks.map((hook, index) => html`<li key=${index}>
            <div class="hook-text">${hook.device && html`<${Tag}>${hook.device}<//>`}<p>${hook.text}</p></div>
            <${Button} size="small" disabled=${replacing} onClick=${() => applyHook(hook)}>Use this opening<//>
          </li>`)}</ol>
        <//></div>`}

        ${script.review && html`<div id="script-review"><${ReviewCard} review=${script.review} stale=${script.review.sig !== undefined && script.review.sig !== signature(text)} text=${text}
          onShow=${showInScript} onDismiss=${() => updateProject(project.id, (d) => { d.script.review = null; })}
          onDrop=${(index) => updateProject(project.id, (d) => { d.script.review.issues.splice(index, 1); })} /></div>`}

        ${asArray(script.versions).length > 0 && html`<${Card} title="Earlier versions" flush>
          <ul class="version-list">${script.versions.map((version) => html`<li key=${version.at}>
            <div><b>${version.label || "Earlier version"}</b><span class="faint"> · ${timeAgo(version.at)} · ${fmtCredits(wordCount(spokenText(version.text)))} words</span></div>
            <div class="row">
              <${CopyButton} text=${version.text} />
              <${Button} size="small" icon="refresh" disabled=${replacing} onClick=${() => { restoreVersion(project.id, version.at); toast("Version restored. What it replaced is kept here too."); }}>Restore<//>
            </div>
          </li>`)}</ul>
        <//>`}
      </div>

      <aside class="side stack" aria-label="Script checks">
        <${LengthCard} stats=${stats} target=${project.targetSec} wpm=${wpm} />
        <${SectionsCard} stats=${stats} beats=${beats} />
        ${sketch ? html`<${JokesCard} stats=${stats} />` : html`<${SourcesCard} stats=${stats} />`}
      </aside>
    </div>

    <${NextStage} project=${project} from="script" ready=${ready} hint=${hint} />
  </div>`;
}

function OutlineCard({ project, beats, open, onToggle }) {
  const edit = (mutate) => updateProject(project.id, (d) => { mutate(d.script.outline); });
  const planned = sum(beats, (beat) => beat.seconds);
  const off = Math.abs(planned - project.targetSec) > project.targetSec * 0.15;
  const missing = asArray(project.script.missing);
  return html`<${Card} title="Outline" actions=${html`
    <span class="muted outline-sum">${beats.length} ${beats.length === 1 ? "beat" : "beats"} · <span class="mono">${fmtClock(planned)}</span> planned of <span class="mono">${fmtClock(project.targetSec)}</span></span>
    ${off && html`<${Tag} kind="hold">${planned > project.targetSec ? "Runs long" : "Runs short"}<//>`}
    <${Button} size="small" kind="ghost" onClick=${onToggle} aria-expanded=${String(open)}>${open ? "Hide" : "Show"}<//>
  `}>
    ${!open ? html`<ol class="outline-brief">${beats.map((beat, index) => html`<li key=${index}><span>${beat.title || "Untitled beat"}</span><span class="faint mono">${beat.seconds}s</span></li>`)}</ol>` : html`
      ${missing.length > 0 && html`<div class="note hold"><b>The research cannot support this yet:</b> ${missing.join(" · ")}</div>`}
      ${beats.map((beat, index) => html`<div class="outline-beat" key=${index}>
        <span class="beat-n mono" aria-hidden="true">${index + 1}</span>
        <div class="stack-s">
          <div class="outline-top">
            <${TextInput} value=${beat.title} aria-label=${"Title of beat " + (index + 1)} placeholder="Beat title" onCommit=${(value) => edit((list) => { list[index].title = value.slice(0, 120); })} />
            <${TextInput} type="number" min="0" max="3600" value=${String(beat.seconds)} aria-label=${"Seconds for beat " + (index + 1)} class="input mono"
              onCommit=${(value) => edit((list) => { list[index].seconds = clamp(Math.round(asNumber(value, 0)), 0, 3600); })} />
            <span class="faint">sec</span>
            <${IconButton} icon="trash" label=${"Remove beat " + (index + 1)} onClick=${() => edit((list) => { list.splice(index, 1); })} />
          </div>
          <${TextInput} value=${beat.purpose} aria-label=${"What beat " + (index + 1) + " does for the viewer"} placeholder="What this beat does for the viewer" onCommit=${(value) => edit((list) => { list[index].purpose = value.slice(0, 400); })} />
          <${TextArea} rows=${Math.max(2, asArray(beat.points).length)} value=${asArray(beat.points).join("\n")} aria-label=${"Points for beat " + (index + 1)} placeholder=${project.format === "sketch" ? "What has to happen in this beat, one point per line." : "Points to make, one per line. Cite claims like [C2]."}
            onCommit=${(value) => edit((list) => { list[index].points = value.split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 10); })} />
        </div>
      </div>`)}
      <div class="row"><${Button} size="small" icon="plus" disabled=${beats.length >= 14} onClick=${() => edit((list) => { list.push({ title: "", purpose: "", seconds: 30, points: [] }); })}>Add a beat<//></div>
    `}
  <//>`;
}

function LengthCard({ stats, target, wpm }) {
  const diff = stats.seconds - target;
  const share = target > 0 ? diff / target : 0;
  const state = !stats.words ? "" : Math.abs(share) <= 0.1 ? "go" : share > 0.3 ? "cut" : "hold";
  const word = !stats.words ? "Nothing to time yet" : Math.abs(share) <= 0.1 ? "On length" : duration(diff) + (diff > 0 ? " over" : " under");
  const scale = Math.max(target * 1.3, stats.seconds, 1);
  return html`<${Card} title="Length">
    <div class="runtime">
      <span class="mono runtime-now">${fmtClock(stats.seconds)}</span>
      <span class="faint">of <span class="mono">${fmtClock(target)}</span></span>
      <${Tag} kind=${state}>${word}<//>
    </div>
    <div class="runbar" role="img" aria-label=${"Running time " + fmtClock(stats.seconds) + " against a target of " + fmtClock(target)}>
      <i class=${state} style=${{ width: (stats.seconds / scale) * 100 + "%" }}></i>
      <b style=${{ left: (target / scale) * 100 + "%" }}></b>
    </div>
    <p class="faint">${fmtCredits(stats.words)} spoken words at ${wpm} words a minute. Change your reading speed in Settings.</p>
  <//>`;
}

function SectionsCard({ stats, beats }) {
  const planned = new Map(beats.map((beat) => [norm(beat.title), beat.seconds]));
  return html`<${Card} title="Sections" flush>
    ${stats.sections.length === 0 ? html`<p class="faint side-empty">Sections appear here with their start times once the script has text.</p>`
      : html`<ol class="section-list">${stats.sections.map((section, index) => {
        const plan = planned.get(norm(section.title));
        return html`<li key=${index}>
          <span class="mono start">${fmtClock(section.start)}</span>
          <span class="name">${section.title}</span>
          <span class="faint len" title=${plan ? "The outline planned " + plan + " seconds for this section" : ""}><span class="mono">${Math.round(section.seconds)}s</span>${plan ? html` of <span class="mono">${plan}s</span>` : ""}</span>
        </li>`;
      })}</ol>`}
  <//>`;
}

function SourcesCard({ stats }) {
  const problems = stats.needs.length + stats.unknown.length;
  return html`<${Card} title="Sources" actions=${stats.inUse.length > 0 && html`<${Tag} kind=${problems ? "cut" : stats.uncited.length ? "hold" : "go"}>${problems ? problems + " to fix" : stats.uncited.length ? stats.uncited.length + " unused" : "All cited"}<//>`} flush>
    ${stats.needs.length > 0 && html`<div class="side-block bad">
      <b>Needs a source</b>
      <ul>${stats.needs.map((need, index) => html`<li key=${index}>${need}</li>`)}</ul>
    </div>`}
    ${stats.unknown.length > 0 && html`<div class="side-block bad">
      <b>Tags that match no claim</b>
      <p>${stats.unknown.map((n) => "[C" + n + "]").join(", ")} ${stats.unknown.length === 1 ? "does" : "do"} not point at a claim in use.</p>
    </div>`}
    ${stats.inUse.length === 0 ? html`<p class="faint side-empty">No claims in use. Facts in this script cannot be checked against anything.</p>`
      : html`<ul class="cite-list">${stats.inUse.map((claim, index) => {
        const cited = stats.cited.has(index + 1);
        return html`<li key=${claim.id} class=${cited ? "" : "uncited"} title=${claim.claim}>
          <${Lamp} state=${cited ? "go" : "hold"} />
          <span class="mono">C${index + 1}</span>
          <span class="what">${claim.claim}</span>
          <span class="sr">${cited ? "cited" : "not cited yet"}</span>
        </li>`;
      })}</ul>`}
    ${stats.inUse.length > 0 && html`<p class="faint side-foot">Green claims are cited in the script. Amber ones are in use but not cited yet.</p>`}
  <//>`;
}

function JokesCard({ stats }) {
  return html`<${Card} title="Your lines" flush>
    ${stats.jokes.length === 0 ? html`<p class="faint side-empty">Places marked [JOKE: …] in the draft are left for your own lines. None are waiting.</p>`
      : html`<div class="side-block">
        <b>${stats.jokes.length} ${stats.jokes.length === 1 ? "place is" : "places are"} waiting for your own joke</b>
        <ul>${stats.jokes.map((joke, index) => html`<li key=${index}>${joke}</li>`)}</ul>
      </div>`}
  <//>`;
}

function ReviewCard({ review, stale, text, onShow, onDismiss, onDrop }) {
  const scores = review.scores || {};
  const issues = asArray(review.issues);
  return html`<${Card} title="Review" actions=${html`
    ${stale && html`<${Tag} kind="hold">Script changed since<//>`}
    <span class="faint">${timeAgo(review.at)}</span>
    <${IconButton} icon="x" label="Dismiss the review" onClick=${onDismiss} />
  `}>
    ${review.verdict && html`<p class="review-verdict">${review.verdict}</p>`}
    <div class="score-row">
      ${[["hook", "Opening"], ["clarity", "Clarity"], ["payoff", "Payoff"]].map(([key, label]) => html`<div class="score" key=${key}>
        <span class="k">${label}</span><span class="mono v">${scores[key] ? scores[key] : "–"}<small> / 5</small></span>
      </div>`)}
    </div>
    ${issues.length === 0 ? html`<p class="muted">No issues listed.</p>` : html`<ul class="issue-list">${issues.map((issue, index) => {
      const info = ISSUE[issue.kind] || ISSUE.unclear;
      const found = !!issue.quote && text.includes(issue.quote);
      return html`<li key=${index}>
        <div class="issue-head">
          <${Tag} kind=${info.kind}>${info.label}<//>
          ${issue.quote && html`<q>${issue.quote}</q>`}
          <${IconButton} icon="check" label="Mark this issue as handled" onClick=${() => onDrop(index)} />
        </div>
        ${issue.problem && html`<p>${issue.problem}</p>`}
        ${issue.fix && html`<p class="issue-fix"><b>Fix:</b> ${issue.fix}</p>`}
        ${found && html`<div><${Button} size="small" kind="ghost" icon="search" onClick=${() => onShow(issue.quote)}>Show in script<//></div>`}
      </li>`;
    })}</ul>`}
  <//>`;
}
