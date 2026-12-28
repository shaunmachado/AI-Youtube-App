import { html } from "../vendor/preact-htm.js";
import { StageHead, NextStage } from "../ui/parts.js";

export function ProduceStage({ project }) {
  return html`<div class="page"><${StageHead} stage="produce" project=${project} /><p class="muted">This stage is being built.</p><${NextStage} project=${project} from="produce" /></div>`;
}
