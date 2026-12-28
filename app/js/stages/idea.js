import { html } from "../vendor/preact-htm.js";
import { StageHead, NextStage } from "../ui/parts.js";

export function IdeaStage({ project }) {
  return html`<div class="page"><${StageHead} stage="idea" project=${project} /><p class="muted">This stage is being built.</p><${NextStage} project=${project} from="idea" /></div>`;
}
