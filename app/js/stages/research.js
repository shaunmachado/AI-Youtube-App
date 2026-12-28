// Stage 02, Research. For informative videos: a brief and a table of claims, each with its
// source, which the creator checks, edits and switches on or off. The script is later written
// only from the claims in use. For sketches the stage is the premise lab instead.
//
// Claims are cited in the script by their position among the claims in use ([C1], [C2], …; see
// prompts.js). Whenever that list changes here, retag() rewrites the tags already in the script
// and outline so every sentence still points at the claim it was written from.

import { html, useState } from "../vendor/preact-htm.js";
import { useStore, getProject, updateProject, useTask, confirmAction, openDialog, openProject, toast } from "../lib/store.js";
import { ask } from "../lib/claude.js";
import { researchBrief, verifyClaims, premiseLab } from "../lib/prompts.js";
import { uid, timeAgo, asArray, asText, safeUrl, hostOf } from "../lib/format.js";
import { Button, IconButton, Field, TextInput, TextArea, Card, Empty, Tag, Stat, Prose, SourceLink, Thinking, TaskError } from "../ui/kit.js";
import { StageHead, NextStage, useClaudeReady, Needs } from "../ui/parts.js";

const MAX_CLAIMS = 40;
const VERDICT = {
  supported: { label: "Supported", kind: "go" },
  partly: { label: "Partly right", kind: "hold" },
  unsupported: { label: "Not supported", kind: "cut" },
  unverifiable: { label: "Could not verify", kind: "" },
};
const CONFIDENCE = { high: { label: "High confidence", kind: "go" }, medium: { label: "Medium confidence", kind: "" }, low: { label: "Low confidence", kind: "hold" } };

/** Text from a reply: strings and numbers only (an object or array where text belongs becomes ""). */
const str = (value, max) => (typeof value === "string" || typeof value === "number" ? asText(value, max).trim() : "");
const norm = (text) => String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const urlKey = (url) => String(url || "").toLowerCase().replace(/^https:\/\/(www\.)?/, "").replace(/#.*$/, "").replace(/\/+$/, "");
const usableIds = (draft) => draft.research.claims.filter((claim) => claim.use).map((claim) => claim.id);
const lines = (text) => String(text || "").split("\n").map((line) => line.trim()).filter(Boolean);
const count = (n, one, many = one + "s") => n + " " + (n === 1 ? one : many);

/** Pages Claude read while searching, as { url, title } with https links only. */
function cleanSources(list) {
  const seen = new Set();
  const out = [];
  for (const source of asArray(list).slice(0, 80)) {
    const url = safeUrl(str(source && source.url, 600));
    if (!url || seen.has(urlKey(url))) continue;
    seen.add(urlKey(url));
    out.push({ url, title: str(source && source.title, 160) });
  }
  return out;
}
/** True when the claim's link, or at least its site, was among the pages Claude read. */
function inResults(url, sources) {
  if (!url) return false;
  const host = hostOf(url);
  return sources.some((source) => urlKey(source.url) === urlKey(url) || (host && hostOf(source.url) === host));
}
function cleanClaim(raw, sources, searched) {
  const item = raw && typeof raw === "object" ? raw : {};
  const url = safeUrl(str(item.url, 600));
  const confidence = CONFIDENCE[String(item.confidence || "").toLowerCase()] ? String(item.confidence).toLowerCase() : "medium";
  return {
    id: uid("c"),
    claim: str(item.claim, 600),
    quote: str(item.quote, 600),
    url,
    publisher: str(item.publisher, 120),
    date: str(item.date, 24),
    kind: String(item.kind || "").toLowerCase() === "primary" ? "primary" : "secondary",
    confidence,
    note: str(item.note, 400),
    use: confidence !== "low",
    opened: false,
    inResults: inResults(url, sources),
    searched: !!searched, // false: this claim came from Claude's memory, not from a search
    check: null,
  };
}

/** Rewrites [C#] tags after the list of claims in use changed. Returns how many tags moved. */
function retag(draft, before) {
  const after = usableIds(draft);
  if (before.length === after.length && before.every((id, index) => id === after[index])) return 0;
  let changed = 0;
  const swap = (text) => String(text || "").replace(/\[C(\d+)\]/g, (whole, n) => {
    const id = before[Number(n) - 1];
    if (!id) return whole;
    const at = after.indexOf(id);
    const next = at < 0 ? "[NEEDS SOURCE: the claim cited here is no longer in use]" : "[C" + (at + 1) + "]";
    if (next !== whole) changed++;
    return next;
  });
  const script = draft.script;
  const text = swap(script.text);
  if (text !== script.text) { script.text = text; script.rev = (script.rev || 0) + 1; }
  script.outline = asArray(script.outline).map((beat) => ({ ...beat, points: asArray(beat.points).map(swap) }));
  script.versions = asArray(script.versions).map((version) => ({ ...version, text: swap(version.text) }));
  return changed;
}
/** Every edit to the claims table goes through here so the script's tags follow along. */
function editClaims(projectId, mutate) {
  let moved = 0;
  updateProject(projectId, (draft) => {
    const before = usableIds(draft);
    mutate(draft.research, draft);
    moved = retag(draft, before);
  });
  if (moved) toast("Source tags in the script were renumbered to match the table.");
  return moved;
}

export function ResearchStage({ project }) {
  return project.format === "sketch" ? html`<${PremiseLab} project=${project} />` : html`<${FactFile} project=${project} />`;
}

// ---- informative formats: brief and claims table -------------------------------------------

/** Asks what to do with a table that already holds claims: "replace", "add" or false. */
function askRerun(project) {
  const cited = /\[C\d+\]/.test(project.script.text || "");
  return new Promise((resolve) => openDialog({
    type: "custom", title: "Research again?", resolve,
    render: (done) => html`
      <p>The table already holds ${count(project.research.claims.length, "claim")}, including any you edited or added by hand.</p>
      ${cited && html`<div class="note hold">Your script cites these claims by number. If you replace the table, every tag in the script becomes a "needs source" marker.</div>`}
      <div class="row dialog-choices">
        <${Button} onClick=${() => done(false)}>Cancel<//>
        <${Button} kind="danger" onClick=${() => done("replace")}>Replace the table<//>
        <${Button} kind="go" onClick=${() => done("add")}>Keep mine, add what is new<//>
      </div>`,
  }));
}

function FactFile({ project }) {
  const channel = useStore((s) => s.channel);
  const claude = useClaudeReady();
  const run = useTask("research:" + project.id + ":brief");
  const check = useTask("research:" + project.id + ":verify");
  const research = project.research;
  const claims = asArray(research.claims);
  const sources = asArray(research.sources);
  const inUse = claims.filter((claim) => claim.use);
  const hasTopic = !!(String(project.title || "").trim() || String(project.idea.seed || "").trim() || String(project.idea.promise || "").trim());
  const busy = run.running || check.running;
  const why = claude.off ? "Claude is not available in this view." : claude.waiting ? "Connecting to Claude." : "";

  const runResearch = async () => {
    const current = getProject(project.id);
    if (!current) return;
    let mode = "replace";
    if (current.research.claims.length) {
      mode = await askRerun(current);
      if (!mode) return;
    }
    await run.run("Researching", async ({ signal }) => {
      const base = getProject(project.id);
      const result = await ask(researchBrief({ channel, project: base }), { json: true, search: true, fresh: base.research.claims.length > 0 || !!base.research.brief, signal });
      const data = result.data && typeof result.data === "object" && !Array.isArray(result.data) ? result.data : {};
      const found = cleanSources(result.sources);
      const fresh = asArray(data.claims).slice(0, 24).map((raw) => cleanClaim(raw, found, result.searched)).filter((claim) => claim.claim);
      const brief = str(data.summary, 4000);
      if (!fresh.length && !brief) throw { code: "invalid_json", message: "The reply held no brief and no claims.", source: "claude" };
      const gaps = asArray(data.gaps).slice(0, 12).map((gap) => str(gap, 300)).filter(Boolean);
      let added = fresh.length;
      editClaims(project.id, (r) => {
        const fill = (key, value) => { if (value || mode === "replace") r[key] = value; }; // adding keeps what is there when the reply leaves a part out
        fill("brief", brief);
        fill("angle", str(data.angle, 600));
        fill("counterpoint", str(data.counterpoint, 800));
        r.searched = result.searched;
        if (mode === "add") {
          const known = new Set(r.claims.map((claim) => norm(claim.claim)));
          const extra = fresh.filter((claim) => !known.has(norm(claim.claim)));
          added = extra.length;
          r.claims = [...r.claims, ...extra].slice(0, MAX_CLAIMS);
          r.sources = cleanSources([...asArray(r.sources), ...found]);
          r.questions = [...new Set([...asArray(r.questions), ...gaps])].slice(0, 16);
        } else {
          r.claims = fresh;
          r.sources = found;
          r.questions = gaps;
          r.verifiedAt = 0;
        }
      });
      toast(mode === "add" ? (added ? count(added, "new claim") + " added to the table." : "Nothing new was found. The table is unchanged.") : count(fresh.length, "claim") + " collected. Open each source before you use it.");
    });
  };

  const verify = () => check.run("Checking every claim again", async ({ signal }) => {
    const base = getProject(project.id);
    if (!base || !base.research.claims.length) return;
    const result = await ask(verifyClaims({ project: base }), { json: true, search: true, fresh: true, signal });
    const rows = Array.isArray(result.data) ? result.data : asArray(result.data && result.data.checks);
    const verdicts = new Map();
    for (const row of rows.slice(0, 80)) {
      if (!row || typeof row !== "object") continue;
      const verdict = String(row.verdict || "").toLowerCase();
      if (!VERDICT[verdict]) continue;
      verdicts.set(String(row.id), { verdict, note: str(row.note, 500), url: safeUrl(str(row.url, 600)) });
    }
    if (!base.research.claims.some((claim) => verdicts.has(claim.id))) throw { code: "invalid_json", message: "The reply held no verdicts for these claims.", source: "claude" };
    let off = 0;
    let flagged = 0;
    editClaims(project.id, (r) => {
      for (const claim of r.claims) {
        const verdict = verdicts.get(claim.id);
        if (!verdict) continue;
        claim.check = verdict;
        if (verdict.verdict === "unsupported" || verdict.verdict === "partly") flagged++;
        if (verdict.verdict === "unsupported" && claim.use) { claim.use = false; off++; }
      }
      r.verifiedAt = Date.now();
      r.verifySearched = result.searched;
    });
    toast(flagged ? count(flagged, "claim needs", "claims need") + " a look." + (off ? " " + off + " not supported and switched off." : "") : "Every checked claim held up.", flagged ? "hold" : "go");
  });

  const opened = inUse.filter((claim) => claim.opened).length;
  const unverified = inUse.filter((claim) => !claim.check || claim.check.verdict === "unverifiable").length;
  const flagged = claims.filter((claim) => claim.check && (claim.check.verdict === "unsupported" || claim.check.verdict === "partly")).length;
  const unseen = claims.filter((claim) => claim.url && !claim.manual && claim.searched !== false && claim.inResults === false).length;
  const filled = claims.length > 0 || !!research.brief;
  const ready = inUse.length >= 3;

  return html`<div class="page wide">
    <${StageHead} stage="research" project=${project} actions=${html`
      <${Button} kind=${filled ? "" : "go"} icon="search" disabled=${!!why || !hasTopic || check.running} busy=${run.running} title=${why || (!hasTopic ? "Set a title or a starting point in Idea first." : "")} onClick=${runResearch}>
        ${filled ? "Research again" : "Run research"}
      <//>
      ${claims.length > 0 && html`<${Button} icon="check" disabled=${!!why || run.running} busy=${check.running} title=${why} onClick=${verify}>Verify claims<//>`}
    `} />

    ${claude.off && html`<div class="note hold"><b>Claude is not available in this view.</b> Research and verification are switched off. You can still add claims by hand and edit the table.</div>`}
    ${!hasTopic && html`<${Needs} action=${html`<${Button} size="small" onClick=${() => openProject(project.id, "idea")}>Open Idea<//>`}>Research works from the title and the promise. Set them in Idea first.<//>`}

    <${Thinking} task=${run} />
    <${TaskError} task=${run} onRetry=${runResearch} />
    <${Thinking} task=${check} />
    <${TaskError} task=${check} onRetry=${verify} />

    ${!filled && !busy && html`<${Empty} title="No fact file yet">
      Run research and Claude searches the web for this video, then returns a short brief and 8 to 14 claims, each with the page it came from. You open the sources, switch off what you do not trust, and the script is written only from what is left. You can also build the table yourself below.
    <//>`}

    ${filled && html`<div class="statrow">
      <${Stat} k="Claims in use" v=${inUse.length + " of " + claims.length} s=${ready ? "The script cites these as C1 to C" + inUse.length : "Keep at least three to write from"} />
      <${Stat} k="Sources opened" v=${opened + " of " + inUse.length} s="Open every source before you record" />
      <${Stat} k="Unverified" v=${unverified} s=${research.verifiedAt ? "Checked " + timeAgo(research.verifiedAt) : "No second check run yet"} />
      <${Stat} k="Flagged" v=${flagged} s=${flagged ? "Wrong or partly right" : "Nothing flagged"} />
    </div>`}

    ${filled && research.searched === false && html`<div class="note hold"><b>This research ran without web search.</b> Search was not available, so the claims come from what Claude remembers and the links may not say what the table says. Find and open a source for every claim before you use it.</div>`}
    ${research.verifiedAt > 0 && research.verifySearched === false && html`<div class="note hold"><b>The last check ran without web search.</b> Its verdicts are Claude's memory, not a verification. Open the sources yourself.</div>`}
    ${unseen > 0 && html`<div class="note hold"><b>${unseen} ${unseen === 1 ? "link was" : "links were"} not among the pages Claude read.</b> Those rows are marked. A link Claude did not open can be misremembered or invented, so open it first.</div>`}

    ${research.brief && html`<${Card} title="Brief">
      <${Prose} text=${research.brief} />
      ${(research.angle || research.counterpoint) && html`<dl class="kv brief-facts">
        ${research.angle && html`<dt>Sharpest true thing</dt><dd>${research.angle}</dd>`}
        ${research.counterpoint && html`<dt>Best counter-argument</dt><dd>${research.counterpoint}</dd>`}
      </dl>`}
      ${asArray(research.questions).length > 0 && html`<div class="note hold gaps">
        <b>Could not be confirmed</b>
        <ul>${research.questions.map((gap, index) => html`<li key=${index}>
          <span>${gap}</span>
          <${IconButton} icon="x" label="Dismiss this gap" onClick=${() => updateProject(project.id, (draft) => { draft.research.questions.splice(index, 1); })} />
        </li>`)}</ul>
      </div>`}
      ${sources.length > 0 && html`<details class="pages">
        <summary>${sources.length} ${sources.length === 1 ? "page" : "pages"} Claude read</summary>
        <ul>${sources.map((source) => html`<li key=${source.url}><${SourceLink} url=${source.url} title=${source.title || hostOf(source.url)} /> <span class="faint">${hostOf(source.url)}</span></li>`)}</ul>
      </details>`}
    <//>`}

    ${(filled || !busy) && html`<${Card} title=${"Claims" + (claims.length ? " · " + claims.length : "")} flush>
      ${claims.length > 0 && html`<div class="claims-wrap"><table class="table claims">
        <thead><tr><th>Use</th><th>Claim</th><th>Source</th><th>Second check</th><th><span class="sr">Actions</span></th></tr></thead>
        <tbody>${claims.map((claim) => html`<${ClaimRow} key=${claim.id} claim=${claim} projectId=${project.id}
          tag=${claim.use ? inUse.indexOf(claim) + 1 : 0} />`)}</tbody>
      </table></div>`}
      <${AddClaim} projectId=${project.id} empty=${claims.length === 0} full=${claims.length >= MAX_CLAIMS} />
    <//>`}

    <${NextStage} project=${project} from="research" ready=${ready}
      hint=${ready ? (opened < inUse.length ? count(inUse.length - opened, "source") + " still unopened. You can write now and check them before recording." : "Every source in use has been opened.") : "Still missing: at least three claims in use."} />
  </div>`;
}

function ClaimRow({ claim, projectId, tag }) {
  const [open, setOpen] = useState(false);
  const patch = (mutate) => editClaims(projectId, (r) => { const row = r.claims.find((c) => c.id === claim.id); if (row) mutate(row); });
  const remove = async () => {
    if (claim.use && !(await confirmAction({ title: "Remove this claim?", body: "The claim leaves the table. Any line in the script that cites it is marked as needing a source.", confirm: "Remove", danger: true }))) return;
    editClaims(projectId, (r) => { r.claims = r.claims.filter((c) => c.id !== claim.id); });
  };
  const verdict = claim.check && VERDICT[claim.check.verdict];
  const confidence = CONFIDENCE[claim.confidence] || CONFIDENCE.medium;
  const rows = Math.min(7, Math.max(2, Math.ceil(String(claim.claim || "").length / 62)));
  const state = !claim.use ? " off" : "";
  const mark = claim.check && claim.check.verdict === "unsupported" ? " bad" : claim.check && claim.check.verdict === "partly" ? " warn" : "";
  return html`
    <tr class=${"claim" + state + mark}>
      <td class="claim-use">
        <label class="check" title=${claim.use ? "In use: the script may cite this claim" : "Not in use: the script will not see this claim"}>
          <input type="checkbox" checked=${!!claim.use} aria-label=${"Use this claim: " + String(claim.claim || "").slice(0, 80)} onChange=${(event) => patch((row) => { row.use = event.target.checked; })} />
          <span class="mono claim-tag">${tag ? "C" + tag : "off"}</span>
        </label>
      </td>
      <td class="claim-text">
        <${TextArea} rows=${rows} value=${claim.claim} aria-label="Claim" placeholder="One checkable statement"
          onCommit=${(value) => patch((row) => { row.claim = value.slice(0, 600); row.check = null; })} />
        ${claim.quote && html`<p class="claim-quote">“${claim.quote}”</p>`}
        ${claim.note && html`<p class="faint claim-note">${claim.note}</p>`}
      </td>
      <td class="claim-source">
        <div class="claim-link">
          <${SourceLink} url=${claim.url} title=${claim.publisher || hostOf(claim.url) || ""} />
          ${claim.date && html`<span class="faint mono"> ${claim.date}</span>`}
        </div>
        <div class="row claim-tags">
          ${!claim.url && html`<${Tag} kind="cut">No link<//>`}
          ${claim.manual ? html`<${Tag}>Added by hand<//>` : html`<${Tag} kind=${confidence.kind}>${confidence.label}<//>`}
          ${!claim.manual && claim.kind === "primary" && html`<${Tag}>Primary<//>`}
          ${!claim.manual && claim.searched === false ? html`<${Tag} kind="hold">From memory<//>`
            : claim.url && !claim.manual && claim.inResults === false && html`<${Tag} kind="hold">Not in search results<//>`}
        </div>
        <label class="check claim-opened">
          <input type="checkbox" checked=${!!claim.opened} disabled=${!claim.url} onChange=${(event) => patch((row) => { row.opened = event.target.checked; })} />
          <span>I opened this source</span>
        </label>
      </td>
      <td class="claim-check">
        ${verdict ? html`<div class="stack-s">
            <span><${Tag} kind=${verdict.kind}>${verdict.label}<//></span>
            ${claim.check.note && html`<span class="claim-verdict">${claim.check.note}</span>`}
            ${claim.check.url && html`<span><${SourceLink} url=${claim.check.url} /></span>`}
            ${claim.check.verdict === "unsupported" && !claim.use && html`<span class="faint">Switched off for you.</span>`}
          </div>`
          : html`<span class="faint">Not checked</span>`}
      </td>
      <td class="claim-actions">
        <${IconButton} icon="edit" label=${open ? "Close source details" : "Edit source details"} onClick=${() => setOpen(!open)} />
        <${IconButton} icon="trash" label="Remove claim" onClick=${remove} />
      </td>
    </tr>
    ${open && html`<tr class="claim-edit"><td></td><td colspan="4">
      <div class="grid3">
        <${Field} label="Source link" hint="Must start with https://"><${TextInput} value=${claim.url} aria-label="Source link" placeholder="https://"
          onCommit=${(value) => patch((row) => { row.url = safeUrl(value); row.opened = false; row.inResults = null; })} /><//>
        <${Field} label="Publisher"><${TextInput} value=${claim.publisher} aria-label="Publisher" onCommit=${(value) => patch((row) => { row.publisher = value.slice(0, 120); })} /><//>
        <${Field} label="Date"><${TextInput} value=${claim.date} aria-label="Date" placeholder="YYYY or YYYY-MM-DD" onCommit=${(value) => patch((row) => { row.date = value.slice(0, 24); })} /><//>
      </div>
      <div class="grid2">
        <${Field} label="Exact words from the source"><${TextArea} rows=${2} value=${claim.quote} aria-label="Exact words from the source" onCommit=${(value) => patch((row) => { row.quote = value.slice(0, 600); })} /><//>
        <${Field} label="Your note"><${TextArea} rows=${2} value=${claim.note} aria-label="Your note" onCommit=${(value) => patch((row) => { row.note = value.slice(0, 400); })} /><//>
      </div>
    </td></tr>`}`;
}

function AddClaim({ projectId, empty, full }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [publisher, setPublisher] = useState("");
  const badUrl = !!url.trim() && !safeUrl(url);
  const add = () => {
    if (!text.trim() || badUrl) return;
    editClaims(projectId, (r) => {
      r.claims.push({ id: uid("c"), claim: text.trim().slice(0, 600), quote: "", url: safeUrl(url), publisher: publisher.trim().slice(0, 120), date: "", kind: "secondary", confidence: "medium", note: "", use: true, opened: false, inResults: false, manual: true, check: null });
    });
    setText(""); setUrl(""); setPublisher("");
  };
  if (full) return html`<div class="claims-add faint">The table is full. Remove a claim to add another.</div>`;
  if (!open) return html`<div class="claims-add row">
    <${Button} size="small" icon="plus" onClick=${() => setOpen(true)}>Add a claim by hand<//>
    ${empty && html`<span class="faint">Something you already know and can source goes here too.</span>`}
  </div>`;
  return html`<div class="claims-add stack">
    <${Field} label="Claim" hint="One checkable statement, in your own words.">
      <textarea class="textarea" rows="2" aria-label="New claim" value=${text} onInput=${(event) => setText(event.target.value)}></textarea>
    <//>
    <div class="grid2">
      <${Field} label="Source link" hint=${badUrl ? "Links must start with https://" : "The page that says it."}>
        <input class="input" aria-label="Source link for the new claim" aria-invalid=${String(badUrl)} placeholder="https://" value=${url} onInput=${(event) => setUrl(event.target.value)} />
      <//>
      <${Field} label="Publisher">
        <input class="input" aria-label="Publisher of the new claim" value=${publisher} onInput=${(event) => setPublisher(event.target.value)} />
      <//>
    </div>
    <div class="row">
      <${Button} kind="go" size="small" icon="plus" disabled=${!text.trim() || badUrl} onClick=${add}>Add claim<//>
      <${Button} kind="ghost" size="small" onClick=${() => setOpen(false)}>Done<//>
    </div>
  </div>`;
}

// ---- sketches: the premise lab -----------------------------------------------------------------

const blankPremise = () => ({ premise: "", game: "", world: "", characters: [], beats: [], button: "", avoid: [] });

function cleanPremise(data) {
  const item = data && typeof data === "object" && !Array.isArray(data) ? data : {};
  return {
    premise: str(item.premise, 600),
    game: str(item.game, 600),
    world: str(item.world, 400),
    characters: asArray(item.characters).slice(0, 6).map((c) => ({ name: str(c && c.name, 60), wants: str(c && c.wants, 300), voice: str(c && c.voice, 300) })).filter((c) => c.name || c.wants),
    beats: asArray(item.beats).slice(0, 8).map((b) => ({ beat: str(b && typeof b === "object" ? b.beat : b, 500), heightens: str(b && (b.heightens_by ?? b.heightens), 300) })).filter((b) => b.beat),
    button: str(item.button, 500),
    avoid: asArray(item.avoid).slice(0, 10).map((line) => str(line, 200)).filter(Boolean),
  };
}

function PremiseLab({ project }) {
  const channel = useStore((s) => s.channel);
  const claude = useClaudeReady();
  const task = useTask("research:" + project.id + ":premise");
  const premise = project.research.premise;
  const hasTopic = !!(String(project.title || "").trim() || String(project.idea.seed || "").trim() || String(project.idea.promise || "").trim());
  const why = claude.off ? "Claude is not available in this view." : claude.waiting ? "Connecting to Claude." : !hasTopic ? "Set a title or a starting point in Idea first." : "";
  const edit = (mutate) => updateProject(project.id, (draft) => { if (!draft.research.premise) draft.research.premise = blankPremise(); mutate(draft.research.premise); });

  const build = async () => {
    const current = getProject(project.id);
    if (!current) return;
    if (current.research.premise && !(await confirmAction({ title: "Build the premise again?", body: "The premise, characters and beats on this page are replaced, including anything you edited.", confirm: "Replace", danger: true }))) return;
    await task.run("Building the premise", async ({ signal }) => {
      const base = getProject(project.id);
      const result = await ask(premiseLab({ channel, project: base }), { json: true, fresh: !!base.research.premise, signal });
      const next = cleanPremise(result.data);
      if (!next.premise && !next.beats.length) throw { code: "invalid_json", message: "The reply held no premise.", source: "claude" };
      updateProject(project.id, (draft) => { draft.research.premise = next; });
    });
  };

  const p = premise || blankPremise();
  const ready = !!(premise && String(p.premise).trim());
  const missing = [!String(p.premise).trim() && "the premise", p.beats.length < 3 && "three beats", !String(p.button).trim() && "a button"].filter(Boolean);

  return html`<div class="page">
    <${StageHead} stage="research" project=${project} lede="A sketch needs an engine, not facts: one unusual thing, the game it sets up, and three beats that heighten it."
      actions=${html`<${Button} kind=${premise ? "" : "go"} icon="bolt" disabled=${!!why} busy=${task.running} title=${why} onClick=${build}>${premise ? "Build again" : "Build the premise"}<//>`} />

    ${claude.off && html`<div class="note hold"><b>Claude is not available in this view.</b> You can still write the premise, the game and the beats yourself.</div>`}
    ${!hasTopic && !premise && html`<${Needs} action=${html`<${Button} size="small" onClick=${() => openProject(project.id, "idea")}>Open Idea<//>`}>The premise lab works from the idea. Set a title or a starting point in Idea first.<//>`}
    <${Thinking} task=${task} />
    <${TaskError} task=${task} onRetry=${build} />

    ${!premise && !task.running && html`<${Empty} title="No premise yet" action=${html`<${Button} size="small" icon="edit" onClick=${() => edit(() => {})}>Write it myself<//>`}>
      Build the premise and Claude turns your idea into the working parts of a scene: the one unusual thing, the pattern that makes it funny, who is in it, three beats that each go further, and the last line. It builds the engine. The jokes stay yours.
    <//>`}

    ${premise && html`
      <div class="statrow">
        <${Stat} k="Beats" v=${p.beats.length + " of 3"} s=${p.beats.length >= 3 ? "Each one should go further" : "A sketch plays its game three times"} />
        <${Stat} k="Characters" v=${p.characters.length} s="Original, and sincere" />
        <${Stat} k="Button" v=${String(p.button).trim() ? "Written" : "Missing"} s="One last turn, then out" />
      </div>

      <${Card} title="The engine">
        <${Field} label="Premise" hint="The one unusual thing, stated plainly.">
          <${TextArea} rows=${2} value=${p.premise} aria-label="Premise" onCommit=${(value) => edit((d) => { d.premise = value; })} />
        <//>
        <${Field} label="The game" hint="The pattern of behaviour that is funny and can repeat.">
          <${TextArea} rows=${2} value=${p.game} aria-label="The game" onCommit=${(value) => edit((d) => { d.game = value; })} />
        <//>
        <${Field} label="World" hint="Where and when, in one sentence.">
          <${TextInput} value=${p.world} aria-label="World" onCommit=${(value) => edit((d) => { d.world = value; })} />
        <//>
      <//>

      <${Card} title="Characters" actions=${html`<${Button} size="small" icon="plus" disabled=${p.characters.length >= 6} onClick=${() => edit((d) => { d.characters.push({ name: "", wants: "", voice: "" }); })}>Add a character<//>`}>
        ${p.characters.length === 0 && html`<p class="faint">No characters yet. Original people only: no real names, no existing franchises.</p>`}
        ${p.characters.map((character, index) => html`<div class="cast-row" key=${index}>
          <${Field} label="Name"><${TextInput} value=${character.name} aria-label=${"Name of character " + (index + 1)} onCommit=${(value) => edit((d) => { d.characters[index].name = value; })} /><//>
          <${Field} label="Wants"><${TextInput} value=${character.wants} aria-label=${"What character " + (index + 1) + " wants"} onCommit=${(value) => edit((d) => { d.characters[index].wants = value; })} /><//>
          <${Field} label="Sounds like"><${TextInput} value=${character.voice} aria-label=${"How character " + (index + 1) + " sounds"} onCommit=${(value) => edit((d) => { d.characters[index].voice = value; })} /><//>
          <${IconButton} icon="trash" label=${"Remove character " + (index + 1)} onClick=${() => edit((d) => { d.characters.splice(index, 1); })} />
        </div>`)}
      <//>

      <${Card} title="Beats" actions=${html`<${Button} size="small" icon="plus" disabled=${p.beats.length >= 8} onClick=${() => edit((d) => { d.beats.push({ beat: "", heightens: "" }); })}>Add a beat<//>`}>
        ${p.beats.length === 0 && html`<p class="faint">No beats yet. Ask "if this is true, what else is true?" and write down the next three answers.</p>`}
        ${p.beats.map((beat, index) => html`<div class="beat-row" key=${index}>
          <span class="beat-n mono" aria-hidden="true">${index + 1}</span>
          <${Field} label="What happens"><${TextArea} rows=${2} value=${beat.beat} aria-label=${"Beat " + (index + 1)} onCommit=${(value) => edit((d) => { d.beats[index].beat = value; })} /><//>
          <${Field} label="How it goes further"><${TextArea} rows=${2} value=${beat.heightens} aria-label=${"How beat " + (index + 1) + " heightens"} onCommit=${(value) => edit((d) => { d.beats[index].heightens = value; })} /><//>
          <${IconButton} icon="trash" label=${"Remove beat " + (index + 1)} onClick=${() => edit((d) => { d.beats.splice(index, 1); })} />
        </div>`)}
      <//>

      <${Card} title="Ending and limits">
        <div class="grid2">
          <${Field} label="Button" hint="The last turn. Then stop.">
            <${TextArea} rows=${3} value=${p.button} aria-label="Button" onCommit=${(value) => edit((d) => { d.button = value; })} />
          <//>
          <${Field} label="Stay away from" hint="One per line: real people, brands, jokes that explain themselves.">
            <${TextArea} rows=${3} value=${asArray(p.avoid).join("\n")} aria-label="Things to stay away from" onCommit=${(value) => edit((d) => { d.avoid = lines(value).slice(0, 10); })} />
          <//>
        </div>
      <//>`}

    <${NextStage} project=${project} from="research" ready=${ready}
      hint=${!premise ? "Still missing: the premise." : missing.length ? "Still missing: " + missing.join(", ") + "." : "The engine is built. Next, write the scene."} />
  </div>`;
}
