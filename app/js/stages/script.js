import { html } from "../vendor/preact-htm.js";
import { StageHead, NextStage } from "../ui/parts.js";

export function ScriptStage({ project }) {
  return html`<div class="page"><${StageHead} stage="script" project=${project} /><p class="muted">This stage is being built.</p><${NextStage} project=${project} from="script" /></div>`;
}
