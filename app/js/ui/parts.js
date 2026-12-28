// Pieces every stage shares. Kept apart from shell.js so stage files never import the shell
// (the shell imports the stages).

import { html } from "../vendor/preact-htm.js";
import { useStore, openDialog, openProject, STAGES, FORMATS } from "../lib/store.js";
import { Button } from "./kit.js";

/** The heading of a stage page: "03 · Explainer", the stage name and its one-line purpose. */
export function StageHead({ stage, project, actions, lede }) {
  const info = STAGES.find((s) => s.id === stage) || STAGES[0];
  const f = FORMATS[project.format] || FORMATS.explainer;
  return html`<header class="page-head">
    <div class="titles">
      <div class="eyebrow">${info.num} · ${f.label}</div>
      <h1>${info.name}</h1>
      <p class="lede">${lede || info.lede}</p>
    </div>
    <div class="actions">${actions}</div>
  </header>`;
}

/** The link to the next stage, shown at the foot of a stage once it has something to hand on. */
export function NextStage({ project, from, ready = true, hint }) {
  const index = STAGES.findIndex((s) => s.id === from);
  const next = STAGES[index + 1];
  if (!next) return null;
  return html`<div class="spread" style=${{ borderTop: "1px solid var(--line-2)", paddingTop: "14px" }}>
    <span class="muted">${hint || ""}</span>
    <${Button} kind=${ready ? "go" : ""} onClick=${() => openProject(project.id, next.id)}>Next: ${next.name}<//>
  </div>`;
}

/** Whether Claude can be asked from this view. Stages use it to explain a disabled button. */
export function useClaudeReady() {
  const sample = useStore((s) => s.caps.sample);
  const status = useStore((s) => s.claude.status);
  return { ready: sample === "on" && status !== "off", waiting: sample === undefined, off: sample === "off" || status === "off" };
}
/** Whether Higgsfield can be reached: "on" | "off" | "unknown" (not tried yet in this visit). */
export function useHiggsState() {
  const mcp = useStore((s) => s.caps.mcp);
  const status = useStore((s) => s.higgs.status);
  return mcp === "off" || status === "off" ? "off" : status === "on" ? "on" : "unknown";
}

/**
 * The one gate in front of every Higgsfield spend. Resolves true only when the viewer presses
 * the Greenlight button. `items` must already carry live quotes: [{ key, label, credits, model }].
 */
export function greenlight({ projectId, title, items, note }) {
  return new Promise((resolve) => openDialog({ type: "greenlight", projectId, title, items, note, resolve }));
}

/** A message shown where a stage needs something from an earlier stage first. */
export const Needs = ({ children, action }) => html`<div class="note hold"><div class="spread"><span>${children}</span>${action}</div></div>`;
