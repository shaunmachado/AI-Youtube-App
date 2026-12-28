// The frame around every view: top bar, the slate rail, dialogs, the settings drawer and toasts.

import { html, useState, useEffect } from "../vendor/preact-htm.js";
import { useStore, getState, go, openProject, setDrawer, closeDialog, openDialog, updateSettings, toast, STAGES, FORMATS, stageStatus, spentOn, spentThisMonth, runTask, useTask } from "../lib/store.js";
import { MODEL_CHOICES } from "../lib/claude.js";
import { refreshBalance, higgsErrorCopy } from "../lib/higgs.js";
import { IMAGE_TIERS, VIDEO_TIERS, PRICES_AS_OF, planCost, dollars } from "../lib/pricing.js";
import { fmtCredits, timeAgo } from "../lib/format.js";
import { Icon, Button, IconButton, Field, Select, Segmented, Check, Lamp, Credits, Meter, TextInput, TaskError } from "./kit.js";
import { HomeView } from "../stages/home.js";
import { ChannelView } from "../stages/channel.js";
import { LedgerView } from "../stages/ledger.js";
import { IdeaStage } from "../stages/idea.js";
import { ResearchStage } from "../stages/research.js";
import { ScriptStage } from "../stages/script.js";
import { ShotsStage } from "../stages/shots.js";
import { ProduceStage } from "../stages/produce.js";
import { PackageStage } from "../stages/package.js";

const STAGE_VIEWS = { idea: IdeaStage, research: ResearchStage, script: ScriptStage, shots: ShotsStage, produce: ProduceStage, package: PackageStage };
const LAMP = { empty: "", part: "hold", done: "go" };

export function App() {
  const route = useStore((s) => s.route);
  const project = useStore((s) => (s.route.view === "project" ? s.projects[s.route.projectId] : null));
  const theme = useStore((s) => s.settings.theme);
  useEffect(() => {
    if (theme === "light" || theme === "dark") document.documentElement.setAttribute("data-theme", theme);
    else document.documentElement.removeAttribute("data-theme");
  }, [theme]);
  // A new screen starts at its top, not wherever the last one was scrolled to.
  useEffect(() => {
    const main = document.getElementById("main");
    if (main) main.scrollTop = 0;
  }, [route.view, route.projectId, route.stage]);

  let view;
  if (route.view === "project" && project) {
    const Stage = STAGE_VIEWS[route.stage] || IdeaStage;
    view = html`<${Stage} key=${project.id + route.stage} project=${project} />`;
  } else if (route.view === "channel") view = html`<${ChannelView} />`;
  else if (route.view === "ledger") view = html`<${LedgerView} />`;
  else view = html`<${HomeView} />`;

  return html`<div class="frame">
    <${TopBar} project=${project} />
    <${Rail} project=${project} />
    <main class="main" id="main">${view}</main>
    <${Dialogs} />
    <${SettingsDrawer} />
    <${Toasts} />
  </div>`;
}

// ---- top bar ------------------------------------------------------------------

function TopBar({ project }) {
  const storage = useStore((s) => s.storage);
  const claude = useStore((s) => s.claude);
  const capsState = useStore((s) => s.caps);
  const higgs = useStore((s) => s.higgs);
  const balance = useTask("higgs:balance");
  const checkBalance = () => balance.run("Checking Higgsfield", ({ signal }) => refreshBalance({ signal }));

  const saved = storage.mode === "loading" ? "Opening your projects…"
    : storage.error ? "Not saved"
    : storage.mode === "local" ? "This browser only"
    : storage.pending ? "Saving…" : "Saved";
  const claudeOff = capsState.sample === "off" || claude.status === "off";

  return html`<header class="top">
    <button class="brand" onClick=${() => go({ view: "home" })} title="All videos"><i class="mark"></i>Greenlight</button>
    <span class="crumb">${project ? html`<b>${project.title || "Untitled video"}</b>` : "Studio"}</span>
    <span class="top-gap"></span>
    <span class="pill pill-saved" title=${storage.error || storage.note || "Projects are saved privately to your Claude account."}>
      <${Lamp} state=${storage.error ? "cut" : storage.mode === "cloud" ? "go" : storage.mode === "local" ? "hold" : ""} /><span class="pill-word">${saved}</span>
    </span>
    <span class="pill" title=${claudeOff ? "Claude is not available in this view. Open Settings for details." : "Writing and research run on your Claude account."}>
      <${Lamp} state=${claudeOff ? "cut" : capsState.sample === "on" ? "go" : ""} />Claude
    </span>
    <button class="pill hf-pill" onClick=${checkBalance} title=${higgs.checkedAt ? "Higgsfield credits, checked " + timeAgo(higgs.checkedAt) + ". Click to refresh." : "Click to check your Higgsfield credits. Checking is free."}>
      <${Lamp} state=${balance.running ? "live" : higgs.status === "on" ? "go" : higgs.status === "off" ? "cut" : ""} />
      ${higgs.credits != null ? html`<span><span class="mono">${fmtCredits(higgs.credits)}</span><span class="pill-word"> credits</span></span>` : balance.running ? "Checking…" : higgs.status === "off" ? "Higgsfield" : html`<span><span class="pill-word">Connect </span>Higgsfield</span>`}
    </button>
    <${IconButton} icon="gear" label="Settings and connections" onClick=${() => setDrawer("settings")} />
  </header>`;
}

// ---- rail ---------------------------------------------------------------------

function Rail({ project }) {
  const route = useStore((s) => s.route);
  const ledger = useStore((s) => s.ledger);
  const settings = useStore((s) => s.settings);
  const item = (current, onClick, num, name, lamp) => html`<button class="rail-item" aria-current=${current ? "page" : undefined} onClick=${onClick}>
    <span class="num">${num}</span><span class="name">${name}</span>${lamp}
  </button>`;
  const status = project ? stageStatus(project) : null;
  const plan = project ? planCost(project.shots.list, settings, project.aspect) : null;
  const spent = project ? spentOn(project.id, ledger) : 0;

  return html`<nav class="rail" aria-label="Studio">
    <div class="rail-label">Studio</div>
    ${item(route.view === "home", () => go({ view: "home" }), "", "Videos")}
    ${item(route.view === "channel", () => go({ view: "channel" }), "", "Channel bible")}
    ${item(route.view === "ledger", () => go({ view: "ledger" }), "", "Credits")}
    ${project && html`
      <div class="rail-label">This video</div>
      ${STAGES.map((stage) => item(route.view === "project" && route.stage === stage.id, () => openProject(project.id, stage.id), stage.num, stage.name, html`<${Lamp} state=${LAMP[status[stage.id]]} />`))}
      <div class="rail-foot">
        <div class="spread"><span>Budget</span><span class="mono">${fmtCredits(spent)} / ${fmtCredits(project.budget)}</span></div>
        <${Meter} made=${spent} planned=${Math.max(spent, plan.total)} cap=${project.budget} />
        <div>${plan.total > 0 ? "Plan: " + fmtCredits(plan.total) + " credits" : "No shots planned yet"}</div>
      </div>`}
  </nav>`;
}

// ---- dialogs ------------------------------------------------------------------

function Dialogs() {
  const dialog = useStore((s) => s.dialog);
  useEffect(() => {
    if (!dialog) return undefined;
    const onKey = (event) => { if (event.key === "Escape") { dialog.resolve && dialog.resolve(false); closeDialog(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialog]);
  if (!dialog) return null;
  const done = (value) => { dialog.resolve && dialog.resolve(value); closeDialog(); };
  if (dialog.type === "greenlight") return html`<${GreenlightDialog} dialog=${dialog} done=${done} />`;
  if (dialog.type === "custom") return html`<div class="scrim" onClick=${(e) => e.target === e.currentTarget && done(false)}>
    <div class=${"dialog " + (dialog.wide ? "wide" : "")} role="dialog" aria-modal="true" aria-label=${dialog.title}>
      <div class="dialog-head"><h2>${dialog.title}</h2><${IconButton} icon="x" label="Close" onClick=${() => done(false)} /></div>
      <div class="dialog-body">${dialog.render(done)}</div>
    </div></div>`;
  return html`<div class="scrim" onClick=${(e) => e.target === e.currentTarget && done(false)}>
    <div class="dialog" role="alertdialog" aria-modal="true" aria-label=${dialog.title}>
      <div class="dialog-head"><h2>${dialog.title}</h2></div>
      <div class="dialog-body"><p>${dialog.body}</p></div>
      <div class="dialog-foot">
        <${Button} onClick=${() => done(false)}>Cancel<//>
        <${Button} kind=${dialog.danger ? "danger" : "go"} onClick=${() => done(true)}>${dialog.confirm}<//>
      </div>
    </div></div>`;
}

function GreenlightDialog({ dialog, done }) {
  const higgs = useStore((s) => s.higgs);
  const ledger = useStore((s) => s.ledger);
  const project = useStore((s) => s.projects[dialog.projectId]);
  const [over, setOver] = useState(false);
  const total = dialog.items.reduce((sum, item) => sum + (item.credits || 0), 0);
  const spent = project ? spentOn(project.id, ledger) : 0;
  const cap = project ? project.budget : 0;
  const breaks = cap > 0 && spent + total > cap + 0.001;
  const short = higgs.credits != null && total > higgs.credits;
  const groups = new Map();
  for (const item of dialog.items) {
    const key = (item.model || "") + "|" + (item.credits || 0);
    const group = groups.get(key) || { model: item.model || "", credits: item.credits || 0, labels: [] };
    group.labels.push(item.label);
    groups.set(key, group);
  }
  return html`<div class="scrim">
    <div class="dialog" role="alertdialog" aria-modal="true" aria-label=${dialog.title}>
      <div class="dialog-head"><h2>${dialog.title}</h2></div>
      <div class="dialog-body">
        ${dialog.note && html`<p class="muted">${dialog.note}</p>`}
        <table class="table">
          <thead><tr><th>What</th><th>Model</th><th class="num">Each</th><th class="num">Credits</th></tr></thead>
          <tbody>${[...groups.values()].map((group) => html`<tr>
            <td>${group.labels.length === 1 ? group.labels[0] : group.labels.length + " items: " + group.labels.slice(0, 3).join(", ") + (group.labels.length > 3 ? "…" : "")}</td>
            <td class="mono">${group.model}</td>
            <td class="num"><${Credits} n=${group.credits} /></td>
            <td class="num"><${Credits} n=${group.credits * group.labels.length} /></td>
          </tr>`)}</tbody>
        </table>
        <dl class="kv">
          <dt>This batch</dt><dd><${Credits} n=${total} /> <span class="faint">about $${dollars(total).toFixed(2)} on the Ultra plan</span></dd>
          <dt>Your balance</dt><dd>${higgs.credits != null ? html`<${Credits} n=${higgs.credits} /> now, <${Credits} n=${higgs.credits - total} /> after` : "Not checked yet. It is checked again before anything is submitted."}</dd>
          ${project && html`<dt>This video</dt><dd><${Credits} n=${spent} /> spent of a <${Credits} n=${cap} /> budget</dd>`}
        </dl>
        ${short && html`<div class="note cut"><b>Your balance does not cover this batch.</b> Trim it, or top up in Higgsfield first.</div>`}
        ${breaks && !short && html`<div class="note hold"><b>This takes the video over its budget</b> by ${fmtCredits(spent + total - cap)} credits.
          <div><${Check} checked=${over} onChange=${setOver}>Go over budget for this batch<//></div></div>`}
        <p class="faint">Quotes come from Higgsfield a moment ago. Failed or blocked generations are normally refunded by Higgsfield.</p>
      </div>
      <div class="dialog-foot">
        <${Button} onClick=${() => done(false)}>Not yet<//>
        <${Button} kind="go" icon="bolt" disabled=${short || (breaks && !over)} onClick=${() => done(true)}>Greenlight · ${fmtCredits(total)} ${total === 1 ? "credit" : "credits"}<//>
      </div>
    </div></div>`;
}

// ---- settings -----------------------------------------------------------------

function SettingsDrawer() {
  const open = useStore((s) => s.drawer === "settings");
  const settings = useStore((s) => s.settings);
  const capsState = useStore((s) => s.caps);
  const claude = useStore((s) => s.claude);
  const higgs = useStore((s) => s.higgs);
  const storage = useStore((s) => s.storage);
  const ledger = useStore((s) => s.ledger);
  const balance = useTask("higgs:balance");
  if (!open) return null;
  const higgsCopy = higgs.error ? higgsErrorCopy(higgs.error) : null;
  const month = spentThisMonth(ledger);
  return html`<div>
    <div class="scrim" style=${{ background: "rgba(10,13,19,.3)" }} onClick=${() => setDrawer(null)}></div>
    <aside class="drawer" aria-label="Settings and connections">
      <div class="dialog-head"><h2>Settings</h2><${IconButton} icon="x" label="Close" onClick=${() => setDrawer(null)} /></div>
      <div class="dialog-body">
        <h3 class="eyebrow">Connections</h3>
        <div class="stack">
          <div class="note ${capsState.sample === "on" && claude.status !== "off" ? "go" : capsState.sample === "off" || claude.status === "off" ? "cut" : ""}">
            <b>Claude</b> ${capsState.sample === "on" && claude.status !== "off"
              ? "runs on your own Claude account. No API key is used. The first request in a visit asks you to allow it."
              : capsState.sample === "off" ? "is not available in this view. Open the studio inside Claude while signed in."
              : claude.status === "off" ? "was not allowed for this page. Reload and choose Allow when asked."
              : "is connecting…"}
            ${claude.calls > 0 && html`<div class="faint">${claude.calls} requests this visit${claude.lastModel ? ", last answered by " + claude.lastModel : ""}. Web search is ${capsState.webSearch === "on" ? "available" : "not available here"}.</div>`}
          </div>
          <div class="note ${higgs.status === "on" ? "go" : higgs.status === "off" ? "cut" : ""}">
            <b>Higgsfield</b> ${higgs.status === "on"
              ? html`is connected${higgs.plan ? " on the " + higgs.plan + " plan" : ""}, with <${Credits} n=${higgs.credits} />.`
              : higgsCopy ? higgsCopy.title + ". " + higgsCopy.body
              : "uses your own Higgsfield connector in Claude. Checking the connection is free."}
            <div class="row" style=${{ marginTop: "8px" }}>
              <${Button} size="small" icon="refresh" busy=${balance.running} onClick=${() => balance.run("Checking Higgsfield", ({ signal }) => refreshBalance({ signal }))}>Check connection<//>
            </div>
            <${TaskError} task=${balance} />
          </div>
          <div class="note ${storage.mode === "cloud" ? "go" : storage.mode === "local" ? "hold" : ""}">
            <b>Your projects</b> ${storage.mode === "cloud" ? "are saved privately to your Claude account. Only you can read them." : storage.mode === "local" ? storage.note : "are loading…"}
            ${storage.error && html`<div>${storage.error}</div>`}
          </div>
        </div>

        <h3 class="eyebrow" style=${{ marginTop: "8px" }}>Claude</h3>
        <${Field} label="Model for research and writing" hint=${(MODEL_CHOICES[settings.model] || MODEL_CHOICES.best).hint}>
          <${Select} value=${settings.model} onChange=${(model) => updateSettings({ model })} options=${Object.entries(MODEL_CHOICES).map(([value, c]) => ({ value, label: c.label }))} />
        <//>
        <${Field} label="Thinking effort" hint="High is slower and uses more of your Claude limits. Research and scripts benefit most.">
          <${Segmented} label="Thinking effort" value=${settings.effort} onChange=${(effort) => updateSettings({ effort })} options=${[{ value: "low", label: "Low" }, { value: "medium", label: "Medium" }, { value: "high", label: "High" }]} />
        <//>
        <${Check} checked=${settings.lightForSmallJobs} onChange=${(lightForSmallJobs) => updateSettings({ lightForSmallJobs })}>Use the Balanced model for small jobs (titles, tags, prompt fixes)<//>

        <h3 class="eyebrow" style=${{ marginTop: "8px" }}>Higgsfield spending</h3>
        <${Field} label="Stills are made with" hint=${(IMAGE_TIERS[settings.stillTier] || IMAGE_TIERS.standard).blurb}>
          <${Select} value=${settings.stillTier} onChange=${(stillTier) => updateSettings({ stillTier })} options=${Object.entries(IMAGE_TIERS).map(([value, t]) => ({ value, label: t.label + " · about " + fmtCredits(t.credits) + (t.credits === 1 ? " credit" : " credits") }))} />
        <//>
        <${Field} label="Monthly credit alarm" hint=${"Spent through this studio this month: " + fmtCredits(month) + " credits. Leave empty for no alarm."}>
          <${TextInput} type="number" value=${settings.monthlyCap ? String(settings.monthlyCap) : ""} placeholder="e.g. 2000" onCommit=${(v) => updateSettings({ monthlyCap: Math.max(0, Number(v) || 0) })} />
        <//>
        <p class="faint">Planning prices are quotes from ${PRICES_AS_OF}: Motion ${fmtCredits(VIDEO_TIERS.motion.per5)}, Dialogue ${fmtCredits(VIDEO_TIERS.talk.per5)} and Hero ${fmtCredits(VIDEO_TIERS.hero.per5)} credits per 5 seconds. Every batch is re-quoted live before you greenlight it.</p>

        <h3 class="eyebrow" style=${{ marginTop: "8px" }}>Reading and display</h3>
        <${Field} label="Speaking pace" hint="Used to turn word counts into running time. 150 words a minute is a natural YouTube pace.">
          <${TextInput} type="number" value=${String(settings.wpm)} onCommit=${(v) => updateSettings({ wpm: Math.min(220, Math.max(90, Number(v) || 150)) })} />
        <//>
        <${Field} label="Theme">
          <${Segmented} label="Theme" value=${settings.theme} onChange=${(theme) => updateSettings({ theme })} options=${[{ value: "auto", label: "Match Claude" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
        <//>
      </div>
    </aside>
  </div>`;
}

function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return html`<div class="toasts" aria-live="polite">${toasts.map((t) => html`<div key=${t.id} class=${"toast " + (t.kind === "go" ? "" : t.kind)}>${t.text}</div>`)}</div>`;
}
