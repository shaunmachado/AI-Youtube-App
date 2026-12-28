// The first screen: every video as a slate, and the way to start a new one.

import { html, useState } from "../vendor/preact-htm.js";
import { useStore, createProject, insertProject, deleteProject, openProject, confirmAction, go, FORMATS, STAGES, stageStatus, spentOn } from "../lib/store.js";
import { timeAgo, fmtCredits, fmtClock } from "../lib/format.js";
import { Button, IconButton, Field, Card, Empty, Tag } from "../ui/kit.js";
import { EXAMPLE_PROJECT } from "../lib/example.js";
import { HiggsfieldStrip } from "../ui/higgsfield.js";

export function HomeView() {
  const projects = useStore((s) => s.projects);
  const storage = useStore((s) => s.storage);
  const channel = useStore((s) => s.channel);
  const ledger = useStore((s) => s.ledger);
  const list = Object.values(projects).sort((a, b) => b.updatedAt - a.updatedAt);
  const loading = storage.mode === "loading";

  return html`<div class="page">
    <header class="page-head">
      <div class="titles">
        <div class="eyebrow">Studio</div>
        <h1>Videos</h1>
        <p class="lede">Each video moves through six stages. Planning, research and writing use Claude and cost no Higgsfield credits. Nothing is generated until you greenlight a quoted price.</p>
      </div>
    </header>

    ${!channel.premise && !loading && html`<div class="note hold"><div class="spread">
      <span><b>Set up your channel bible first.</b> Ten minutes there makes every idea, script and image prompt sound and look like your channel.</span>
      <${Button} size="small" onClick=${() => go({ view: "channel" })}>Open channel bible<//>
    </div></div>`}

    <${HiggsfieldStrip} />

    <${NewVideo} />

    ${loading ? html`<div class="thinking"><i class="stripes"></i><div class="grow">Opening your saved projects…</div></div>`
      : list.length === 0 ? html`<${Empty} title="No videos yet" action=${html`<${Button} onClick=${() => openProject(insertProject(EXAMPLE_PROJECT), "script")}>Load the example video<//>`}>
          Start one above, or load a finished example to see what each stage looks like when it is filled in. The example is an ordinary project: edit it or delete it.
        <//>`
      : html`<div class="slates">${list.map((project) => html`<${Slate} key=${project.id} project=${project} spent=${spentOn(project.id, ledger)} />`)}</div>`}
  </div>`;
}

function NewVideo() {
  const [format, setFormat] = useState("explainer");
  const [seed, setSeed] = useState("");
  const start = () => {
    const id = createProject({ format, seed: seed.trim() });
    setSeed("");
    openProject(id, "idea");
  };
  return html`<${Card} title="Start a video">
    <div class="grid3">${Object.entries(FORMATS).map(([key, f]) => html`<button type="button" class="card" style=${{ textAlign: "left", cursor: "pointer", padding: "12px 14px", borderColor: format === key ? "var(--go)" : undefined, boxShadow: format === key ? "inset 0 0 0 1px var(--go)" : undefined }}
        aria-pressed=${String(format === key)} onClick=${() => setFormat(key)}>
      <div class="spread"><b>${f.label}</b><span class="faint mono">${fmtClock(f.targetSec)}</span></div>
      <div class="muted" style=${{ fontSize: "13px", marginTop: "4px" }}>${f.blurb}</div>
      <div class="faint" style=${{ fontSize: "12px", marginTop: "6px" }}>Starting budget ${fmtCredits(f.budget)} credits</div>
    </button>`)}</div>
    <${Field} label="What is it about? (optional)" hint="A topic, a question, a half-formed joke. Leave it empty and the Idea stage will pitch from your channel bible.">
      <input class="input" value=${seed} onInput=${(e) => setSeed(e.target.value)} onKeyDown=${(e) => e.key === "Enter" && start()} placeholder="e.g. why every keyboard still uses QWERTY" />
    <//>
    <div class="row"><${Button} kind="go" icon="plus" onClick=${start}>Start ${FORMATS[format].label.toLowerCase()}<//></div>
  <//>`;
}

function Slate({ project, spent }) {
  const status = stageStatus(project);
  const f = FORMATS[project.format] || FORMATS.explainer;
  const current = STAGES.find((stage) => status[stage.id] !== "done") || STAGES[STAGES.length - 1];
  const remove = async (event) => {
    event.stopPropagation();
    if (await confirmAction({ title: "Delete this video?", body: "“" + (project.title || "Untitled video") + "” and everything planned in it will be removed. Anything already generated stays in your Higgsfield library.", confirm: "Delete", danger: true })) deleteProject(project.id);
  };
  return html`<div class="slate" role="button" tabindex="0" onClick=${() => openProject(project.id, current.id)} onKeyDown=${(e) => e.key === "Enter" && openProject(project.id, current.id)}>
    <div class="clap"></div>
    <div class="inner">
      <div class="spread" style=${{ alignItems: "flex-start" }}>
        <h3>${project.title || project.idea.seed || "Untitled video"}</h3>
        <${IconButton} icon="trash" label="Delete video" onClick=${remove} />
      </div>
      <div class="steps" title="Idea, research, script, shots, produce, package">${STAGES.map((stage) => html`<i class=${status[stage.id] === "done" ? "done" : status[stage.id] === "part" ? "part" : ""}></i>`)}</div>
      <div class="meta">
        <${Tag}>${f.label}<//>
        <span>Next: ${current.name}</span>
        <span>·</span><span>${timeAgo(project.updatedAt)}</span>
        ${spent > 0 && html`<span>·</span><span class="mono">${fmtCredits(spent)} cr</span>`}
      </div>
    </div>
  </div>`;
}
