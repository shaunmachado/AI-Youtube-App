// Entry point. Renders at once, then lights features up as the viewer's capabilities answer.
import { html, render, useErrorBoundary } from "./vendor/preact-htm.js";
import { App } from "./ui/shell.js";
import { resolveCaps } from "./lib/caps.js";
import { loadAll } from "./lib/persist.js";
import { getState, go } from "./lib/store.js";

function Root() {
  const [error, reset] = useErrorBoundary();
  if (error) {
    return html`<div class="boot" role="alert">
      <div class="boot-mark" aria-hidden="true"></div>
      <p><b>This view hit a problem and stopped drawing.</b></p>
      <p>Your saved projects are not affected. ${String((error && error.message) || error).slice(0, 200)}</p>
      <button class="btn" onClick=${reset}>Try again</button>
    </div>`;
  }
  return html`<${App} />`;
}

resolveCaps();
const root = document.getElementById("app");
root.textContent = "";
render(html`<${Root} />`, root);

loadAll().then(() => {
  // Reopen the video that was open last time, if it still exists.
  const { settings, projects, route } = getState();
  const last = settings.last;
  if (route.view === "home" && last && last.projectId && projects[last.projectId]) go({ view: "project", projectId: last.projectId, stage: last.stage || "idea" });
});
