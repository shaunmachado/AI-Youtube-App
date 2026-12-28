// Stage 01, Idea. The creator gives a starting point, Claude pitches angles (searching the web
// for what already exists and for evidence that people care), and one angle becomes the video's
// title, promise and opening line. Everything Claude returns is treated as text to check.

import { html, useState, useEffect } from "../vendor/preact-htm.js";
import { useStore, getProject, updateProject, useTask, confirmAction, FORMATS, spentOn } from "../lib/store.js";
import { ask } from "../lib/claude.js";
import { ideaAngles } from "../lib/prompts.js";
import { dollars } from "../lib/pricing.js";
import { uid, clamp, fmtClock, fmtCredits, asArray, asText, safeUrl } from "../lib/format.js";
import { Button, IconButton, Field, TextInput, TextArea, Card, Empty, Tag, SourceLink, Thinking, TaskError } from "../ui/kit.js";
import { StageHead, NextStage, useClaudeReady } from "../ui/parts.js";

const TITLE_AIM = 55;   // longer titles are cut off on phones
const MAX_ANGLES = 18;
const COST = {
  low: { label: "Low spend", kind: "go", title: "Mostly stills: cheap to make on Higgsfield." },
  medium: { label: "Medium spend", kind: "", title: "A mix of stills and a few moving shots." },
  high: { label: "High spend", kind: "hold", title: "Many moving shots or lip-sync: plan the budget before you commit." },
};

/** Text from a reply: strings and numbers only (an object or array where text belongs becomes ""). */
const str = (value, max) => (typeof value === "string" || typeof value === "number" ? asText(value, max).trim() : "");
const norm = (text) => String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const urlKey = (url) => String(url || "").toLowerCase().replace(/^https:\/\/(www\.)?/, "").replace(/#.*$/, "").replace(/\/+$/, "");

/** One angle from Claude's reply, cut to size and with any link that is not https dropped. */
function cleanAngle(raw, result) {
  const item = raw && typeof raw === "object" ? raw : {};
  const proofUrl = safeUrl(str(item.proof_url ?? item.proofUrl, 600));
  const cost = String(item.cost || "").toLowerCase();
  const seen = new Set(asArray(result.sources).map((source) => urlKey(source && source.url)));
  return {
    id: uid("a"),
    title: str(item.title, 120),
    hook: str(item.hook, 400),
    promise: str(item.promise, 400),
    why: str(item.why, 600),
    proof: str(item.proof, 600),
    proofUrl,
    visual: str(item.visual, 600),
    cost: COST[cost] ? cost : "medium",
    risk: str(item.risk, 600),
    searched: !!result.searched,                      // false: Claude answered from memory
    inResults: !!proofUrl && seen.has(urlKey(proofUrl)), // the proof link was among the pages Claude read
  };
}

export function IdeaStage({ project }) {
  const channel = useStore((s) => s.channel);
  const wpm = useStore((s) => s.settings.wpm) || 150;
  const spent = useStore((s) => spentOn(project.id, s.ledger));
  const claude = useClaudeReady();
  const task = useTask("idea:" + project.id + ":angles");
  const idea = project.idea;
  const angles = asArray(idea.angles);
  const f = FORMATS[project.format] || FORMATS.explainer;
  const edit = (mutate) => updateProject(project.id, mutate);

  const hasBrief = !!(String(idea.seed || "").trim() || channel.premise || project.title);
  const full = angles.length >= MAX_ANGLES;
  const cannot = claude.off ? "Claude is not available in this view." : claude.waiting ? "Connecting to Claude." : !hasBrief ? "Write a line about the video first, or fill in your channel bible." : full ? "Remove a few angles to make room for more." : "";

  const pitch = () => task.run(angles.length ? "Pitching more angles" : "Pitching angles", async ({ signal }) => {
    const current = getProject(project.id);
    if (!current) return;
    const existing = asArray(current.idea.angles).map((angle) => angle.title).filter(Boolean);
    const result = await ask(ideaAngles({ channel, project: current, existing }), { json: true, search: true, fresh: existing.length > 0, signal });
    const raw = Array.isArray(result.data) ? result.data : asArray(result.data && result.data.angles);
    const taken = new Set(existing.map(norm));
    const fresh = [];
    for (const item of raw.slice(0, 8)) {
      const angle = cleanAngle(item, result);
      if (!angle.title || taken.has(norm(angle.title))) continue;
      taken.add(norm(angle.title));
      fresh.push(angle);
    }
    if (!fresh.length) throw { code: "invalid_json", message: "The reply held no new angles.", source: "claude" };
    updateProject(project.id, (draft) => { draft.idea.angles = [...asArray(draft.idea.angles), ...fresh].slice(0, MAX_ANGLES + 6); });
  });

  const useAngle = (index) => edit((draft) => {
    const angle = draft.idea.angles[index];
    if (!angle) return;
    draft.idea.chosen = index;
    draft.title = angle.title;
    draft.idea.promise = angle.promise;
    draft.idea.hook = angle.hook;
  });
  const removeAngle = (index) => edit((draft) => {
    draft.idea.angles.splice(index, 1);
    if (draft.idea.chosen === index) draft.idea.chosen = -1;
    else if (draft.idea.chosen > index) draft.idea.chosen -= 1;
  });
  const clearAngles = async () => {
    if (!(await confirmAction({ title: "Clear all angles?", body: "The pitched angles are removed. The title, promise and opening line you have set stay as they are.", confirm: "Clear angles", danger: true }))) return;
    edit((draft) => { draft.idea.angles = []; draft.idea.chosen = -1; });
  };

  const fromMemory = angles.some((angle) => angle.searched === false);
  const ready = !!(String(project.title || "").trim() && String(idea.promise || "").trim());
  const missing = [!String(project.title || "").trim() && "a title", !String(idea.promise || "").trim() && "a promise"].filter(Boolean);

  return html`<div class="page wide">
    <${StageHead} stage="idea" project=${project} />

    ${claude.off && html`<div class="note hold"><b>Claude is not available in this view.</b> Pitching is switched off, but you can still write the title, promise and opening line yourself. Open Settings to see why.</div>`}

    <div class="split write-split">
      <div class="stack">
        <${Card} title="Starting point">
          <${Field} label="What is this video about?" hint="A topic, a question, a half-formed joke. Leave it empty and Claude pitches from your channel bible.">
            <${TextArea} rows=${3} value=${idea.seed} aria-label="What is this video about?" placeholder="e.g. why every keyboard still uses QWERTY"
              onCommit=${(value) => edit((draft) => { draft.idea.seed = value; })} />
          <//>
          <div class="row">
            <${Button} kind=${angles.length ? "" : "go"} icon=${angles.length ? "plus" : "search"} disabled=${!!cannot} busy=${task.running} title=${cannot} onClick=${pitch}>
              ${angles.length ? "More angles" : "Pitch angles"}
            <//>
            <span class="muted grow-text">${cannot || (angles.length
              ? "Asks for six more that do not repeat the ones below."
              : "Claude looks at what already exists on the topic, then pitches six angles with a title, an opening line and the evidence it found.")}</span>
          </div>
          <${Thinking} task=${task} />
          <${TaskError} task=${task} onRetry=${pitch} />
        <//>

        ${angles.length === 0 && !task.running && html`<${Empty} title="No angles yet">
          An angle is one specific way into the topic: a title that makes a promise, the first line that confirms it, and a reason to think people will click. Pitch angles to get six to choose from, or skip this and write your own title and promise in the panel beside this one.
        <//>`}

        ${angles.length > 0 && html`<section class="stack" aria-label="Pitched angles">
          <div class="spread">
            <h2 class="section-title">Angles <span class="faint mono">${angles.length}</span></h2>
            <${Button} kind="ghost" size="small" icon="trash" onClick=${clearAngles}>Clear<//>
          </div>
          ${fromMemory && html`<div class="note hold"><b>Some of these were pitched without web search.</b> Search was not available, so Claude answered from memory. Treat the evidence lines marked "from memory" as guesses and look for yourself before you commit.</div>`}
          <div class="angles">
            ${angles.map((angle, index) => html`<${AngleCard} key=${angle.id || index} angle=${angle} n=${index + 1} chosen=${idea.chosen === index}
              onUse=${() => useAngle(index)} onRemove=${() => removeAngle(index)} />`)}
          </div>
        </section>`}
      </div>

      <aside class="side stack" aria-label="The video">
        <${Card} title="The video">
          <${Field} label="Title" hint=${project.title ? "" : "Aim for " + TITLE_AIM + " characters or fewer so phones do not cut it off."}>
            <${TextInput} value=${project.title} aria-label="Title" maxlength="100" placeholder="The promise, in the viewer's words"
              onCommit=${(value) => edit((draft) => { draft.title = value.slice(0, 100); })} />
            <${TitleCount} title=${project.title} />
          <//>
          <${Field} label="Promise" hint="What the viewer gets, in one sentence. The video has to keep it.">
            <${TextArea} rows=${2} value=${idea.promise} aria-label="Promise to the viewer" placeholder="By the end you will know…"
              onCommit=${(value) => edit((draft) => { draft.idea.promise = value; })} />
          <//>
          <${Field} label="Opening line" hint="The first thing you say. No greeting: confirm the title and open a question.">
            <${TextArea} rows=${2} value=${idea.hook} aria-label="Opening line" placeholder="The first spoken sentence"
              onCommit=${(value) => edit((draft) => { draft.idea.hook = value; })} />
          <//>
          <div class="grid2">
            <${Field} label="Target length (seconds)">
              <${NumberInput} value=${project.targetSec} min=${10} max=${3600} label="Target length in seconds"
                onCommit=${(value) => edit((draft) => { draft.targetSec = value; })} />
              <div class="hint"><span class="mono">${fmtClock(project.targetSec)}</span> on the clock, about ${fmtCredits(Math.round((project.targetSec / 60) * wpm))} spoken words</div>
            <//>
            <${Field} label="Credit budget">
              <${NumberInput} value=${project.budget} min=${0} max=${5000} label="Higgsfield credit budget"
                onCommit=${(value) => edit((draft) => { draft.budget = value; })} />
              <div class="hint">About $${dollars(project.budget).toFixed(2)} on the Ultra plan${spent > 0 ? ". " + fmtCredits(spent) + " spent so far" : ""}</div>
            <//>
          </div>
          <div class="row tags-row">
            <${Tag}>${f.label}<//><${Tag}>${project.aspect}<//>
            <span class="faint" title=${f.blurb}>The format is fixed for this video.</span>
          </div>
        <//>
      </aside>
    </div>

    <${NextStage} project=${project} from="idea" ready=${ready}
      hint=${ready ? (project.format === "sketch" ? "Next, build the premise into a scene." : "Next, collect the facts this promise needs.") : "Still missing: " + missing.join(" and ") + ". Choose an angle or write them yourself."} />
  </div>`;
}

function TitleCount({ title }) {
  const length = String(title || "").length;
  if (!length) return null;
  const over = length > TITLE_AIM;
  return html`<div class=${"count " + (over ? "hold" : "go")} aria-live="polite">
    <span class="mono">${length}</span> ${length === 1 ? "character" : "characters"}${over ? ", " + (length - TITLE_AIM) + " over. Phones cut titles off near " + TITLE_AIM + "." : ". Aim for " + TITLE_AIM + " or fewer."}
  </div>`;
}

function AngleCard({ angle, n, chosen, onUse, onRemove }) {
  const cost = COST[angle.cost] || COST.medium;
  const long = String(angle.title || "").length > TITLE_AIM;
  return html`<article class=${"angle" + (chosen ? " chosen" : "")}>
    <header class="angle-head">
      <span class="angle-n mono" aria-hidden="true">${String(n).padStart(2, "0")}</span>
      <h3>${angle.title}</h3>
      <${IconButton} icon="x" label=${"Remove angle " + n} onClick=${onRemove} />
    </header>
    ${angle.hook && html`<p class="angle-hook">${angle.hook}</p>`}
    <dl class="kv angle-facts">
      ${angle.promise && html`<dt>Promise</dt><dd>${angle.promise}</dd>`}
      ${angle.why && html`<dt>Why it could work</dt><dd>${angle.why}</dd>`}
      ${(angle.proof || angle.proofUrl) && html`<dt>Evidence</dt><dd>
        ${angle.proof}${" "}
        ${angle.proofUrl && html`<${SourceLink} url=${angle.proofUrl} />`}${" "}
        ${angle.proofUrl && angle.searched !== false && angle.inResults === false && html`<${Tag} kind="hold">Link was not in the search results<//>`}
        ${angle.searched === false && html`<${Tag} kind="hold">From memory<//>`}
      </dd>`}
      ${angle.visual && html`<dt>On screen</dt><dd>${angle.visual}</dd>`}
      ${angle.risk && html`<dt>Risk</dt><dd>${angle.risk}</dd>`}
    </dl>
    <footer class="row angle-foot">
      ${chosen
        ? html`<${Tag} kind="go">Chosen for this video<//>`
        : html`<${Button} size="small" icon="check" onClick=${onUse}>Use this angle<//>`}
      <span title=${cost.title}><${Tag} kind=${cost.kind}>${cost.label}<//></span>
      ${long && html`<span class="faint">Title is ${angle.title.length} characters: trim it after you choose.</span>`}
    </footer>
  </article>`;
}

/** A whole-number field that keeps what is typed until blur or Enter, then clamps it. */
function NumberInput({ value, min, max, label, onCommit }) {
  const [draft, setDraft] = useState(String(value ?? ""));
  useEffect(() => { setDraft(String(value ?? "")); }, [value]);
  const commit = () => {
    const typed = Number(draft);
    const next = Number.isFinite(typed) && draft.trim() !== "" ? clamp(Math.round(typed), min, max) : value;
    setDraft(String(next));
    if (next !== value) onCommit(next);
  };
  return html`<input class="input mono" type="number" inputmode="numeric" min=${min} max=${max} step="1" aria-label=${label} value=${draft}
    onInput=${(event) => setDraft(event.target.value)} onBlur=${commit} onKeyDown=${(event) => { if (event.key === "Enter") event.target.blur(); }} />`;
}
