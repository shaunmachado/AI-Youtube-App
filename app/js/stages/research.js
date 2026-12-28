import { html } from "../vendor/preact-htm.js";
import { StageHead, NextStage } from "../ui/parts.js";

export function ResearchStage({ project }) {
  return html`<div class="page"><${StageHead} stage="research" project=${project} /><p class="muted">This stage is being built.</p><${NextStage} project=${project} from="research" /></div>`;
}
