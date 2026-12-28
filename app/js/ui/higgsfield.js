// The Higgsfield credits section: connect, see how many credits are left, and what they cover.
//
//   HiggsfieldCredits   the full section, at the top of the Credits view
//   HiggsfieldStrip     the one-line form on the Videos screen
//
// Both use the same "higgs:balance" task as the pill in the top bar, so a check started in one
// place shows in all of them. Reading the balance is free and submits nothing. The first call
// of a visit only ever follows a click, because Claude may ask the viewer to allow it then.

import { html } from "../vendor/preact-htm.js";
import { useStore, useTask, go, FORMATS } from "../lib/store.js";
import { refreshBalance, higgsErrorCopy } from "../lib/higgs.js";
import { stillPrice, clipPrice } from "../lib/pricing.js";
import { fmtCredits, timeAgo } from "../lib/format.js";
import { Button, Icon, Lamp, Tag, Thinking } from "./kit.js";

const HIGGSFIELD_SITE = "https://higgsfield.ai";
/** Below this a balance cannot pay for even a stills-only Short, so the section says so. */
const LOW_BALANCE = 30;

/** The one balance check every screen shares. */
export function useBalanceCheck() {
  const task = useTask("higgs:balance");
  return { task, check: () => task.run("Checking Higgsfield", ({ signal }) => refreshBalance({ signal })) };
}

/** The balance saved by an earlier visit, or null. It comes back from storage, so it is re-checked. */
function lastKnown(settings) {
  const last = settings && settings.higgsLast;
  const credits = last ? Number(last.credits) : NaN;
  const at = last ? Number(last.at) : NaN;
  if (!Number.isFinite(credits) || !Number.isFinite(at) || at <= 0) return null;
  return { credits, at, plan: String(last.plan || "") };
}

const planName = (plan) => (plan ? plan.charAt(0).toUpperCase() + plan.slice(1).replace(/_/g, " ") + " plan" : "");

/**
 * Everything the two views need to know:
 *   mode  "checking" | "on" | "off" | "error" | "idle"
 *   copy  wording for "off" and "error": { title, body, canRetry, steps? }
 */
function useHiggsfield() {
  const higgs = useStore((s) => s.higgs);
  const mcp = useStore((s) => s.caps.mcp);
  const settings = useStore((s) => s.settings);
  const { task, check } = useBalanceCheck();
  const last = lastKnown(settings);
  let mode = "idle";
  let copy = null;
  if (task.running) mode = "checking";
  else if (mcp === "off" || higgs.status === "off") { mode = "off"; copy = higgsErrorCopy(higgs.error || { code: "unavailable" }); }
  else if (task.error) { mode = "error"; copy = higgsErrorCopy(task.error); }
  else if (higgs.status === "on" && higgs.checkedAt > 0) mode = "on";
  return { higgs, settings, task, check, last, mode, copy };
}

/** What a balance covers, from the prices the studio plans with (live quotes where it has them). */
function coverage(credits, settings) {
  const each = (label, price, per) => ({ label, per, count: price > 0 ? Math.floor(credits / price) : 0 });
  const unit = (price) => fmtCredits(price) + (price === 1 ? " credit each" : " credits each");
  const still = stillPrice(settings, "standard", "16:9");
  const motion = clipPrice(settings, "motion", 5, "16:9");
  const hero = clipPrice(settings, "hero", 5, "16:9");
  return [
    each("Standard stills", still, unit(still)),
    each("Motion clips, 5 s", motion, unit(motion)),
    each("Hero clips, 5 s", hero, unit(hero)),
    ...["short", "sketch", "explainer"].map((key) => each(FORMATS[key].label + (key === "sketch" ? "es" : "s"), FORMATS[key].budget, "at a " + fmtCredits(FORMATS[key].budget) + " credit budget")),
  ];
}

const STEPS = {
  connect: ["In Claude, open Settings, then Connectors.", "Find Higgsfield, add it if it is not in your list, and press Connect. Sign in with your Higgsfield account when it asks.", "Come back to this page and press Try again."],
  reconnect: ["In Claude, open Settings, then Connectors.", "Find Higgsfield and reconnect it, signing in with your Higgsfield account.", "Come back to this page and press Try again."],
};

const SiteLink = ({ children = "Open Higgsfield" }) =>
  html`<a class="btn" href=${HIGGSFIELD_SITE} target="_blank" rel="noopener noreferrer"><${Icon} name="out" />${children}</a>`;

export function HiggsfieldCredits() {
  const { higgs, settings, task, check, last, mode, copy } = useHiggsfield();
  const credits = higgs.credits;
  // A refresh that fails for a passing reason keeps the number this visit already read.
  const stillOn = mode === "error" && higgs.status === "on" && higgs.checkedAt > 0;
  const showOn = mode === "on" || stillOn;
  const showFix = mode === "off" || (mode === "error" && !stillOn);
  const retry = () => { task.clearError(); check(); };
  const tag = showOn ? html`<${Tag} kind="go">Connected<//>`
    : mode === "off" ? html`<${Tag} kind="cut">Not connected<//>`
    : mode === "error" ? html`<${Tag} kind="cut">Check failed<//>`
    : mode === "checking" ? html`<${Tag}>Checking<//>`
    : last ? html`<${Tag}>Not checked this visit<//>` : html`<${Tag}>Not connected yet<//>`;

  return html`<section class="card hf" aria-label="Higgsfield credits">
    <header class="card-head"><h2>Higgsfield credits</h2>${tag}</header>
    <div class="card-body">
      ${mode === "checking" && html`<${Thinking} task=${task} />`}

      ${showOn && html`
        ${stillOn && html`<div class="note cut" role="alert"><b>${copy.title}</b><div>${copy.body}</div></div>`}
        <div class="hf-main">
          <div class="hf-figure" aria-live="polite">
            ${credits != null
              ? html`<div class="hf-num">${fmtCredits(credits)}</div><div class="hf-unit">credits remaining</div>`
              : html`<div class="hf-lead">Connected</div><div class="muted">Higgsfield answered but did not report a balance. Open Higgsfield to see it there.</div>`}
            <div class="faint">${[planName(higgs.plan), "checked " + (timeAgo(higgs.checkedAt) || "just now")].filter(Boolean).join(" · ")}</div>
          </div>
          <div class="hf-actions">
            <${Button} icon="refresh" onClick=${retry}>Refresh<//>
            <${SiteLink} />
          </div>
        </div>
        ${credits != null && credits < LOW_BALANCE && html`<div class="note hold"><b>${credits <= 0 ? "No credits left." : "Running low."}</b> ${credits <= 0 ? "Nothing can be generated" : "This will not cover a full video"} until you top up in Higgsfield. Planning, research and writing still work, because they run on Claude.</div>`}
        ${credits != null && credits >= LOW_BALANCE && html`<div class="stack" style=${{ gap: "8px" }}>
          <div class="eyebrow" style=${{ margin: 0 }}>What that covers if it all went on one thing</div>
          <div class="hf-buys">${coverage(credits, settings).map((row) => html`<div class="hf-buy" key=${row.label}>
            <b>${row.count.toLocaleString("en-US")}</b><span>${row.label}</span><small>${row.per}</small>
          </div>`)}</div>
        </div>`}
        <div class="faint">Checking your balance is free. Nothing is spent until you greenlight a quoted batch in the Produce or Package stage.</div>`}

      ${mode === "idle" && html`
        <div class="hf-main">
          <div class="hf-figure">
            ${last
              ? html`<div class="hf-num stale">${fmtCredits(last.credits)}</div><div class="hf-unit">credits when last checked, ${timeAgo(last.at)}</div>`
              : html`<div class="hf-lead">See how many credits you have left</div>`}
            <div class="muted">${last ? "Refresh to read today's balance. " : "Connect to read your balance. "}It goes through your own Higgsfield connector in Claude, so no Higgsfield password or key is typed into this page, and checking spends nothing. Claude may ask you to allow it first. That permission also covers generating, but nothing is generated until you greenlight a quoted batch.</div>
          </div>
          <div class="hf-actions">
            <${Button} kind="go" size="big" icon=${last ? "refresh" : "bolt"} onClick=${check}>${last ? "Refresh balance" : "Connect Higgsfield"}<//>
          </div>
        </div>`}

      ${showFix && html`
        <div class="note cut" role="alert"><b>${copy.title}</b><div>${copy.body}</div></div>
        ${copy.steps && html`<ol class="hf-steps">${STEPS[copy.steps].map((step) => html`<li>${step}</li>`)}</ol>`}
        <div class="hf-actions">
          ${copy.canRetry && html`<${Button} kind="go" icon="refresh" onClick=${retry}>Try again<//>`}
          <${SiteLink} />
        </div>
        ${last && html`<div class="faint">Last known balance: ${fmtCredits(last.credits)} credits, ${timeAgo(last.at)}.</div>`}`}
    </div>
  </section>`;
}

/** The short form for the Videos screen: the number, or the way to get it, and a way to the full section. */
export function HiggsfieldStrip() {
  const { higgs, task, check, last, mode, copy } = useHiggsfield();
  const details = html`<${Button} size="small" kind="ghost" onClick=${() => go({ view: "ledger" })}>${mode === "off" || mode === "error" ? "How to fix it" : "Details"}<//>`;
  return html`<section class="card hf-strip" aria-label="Higgsfield credits">
    <div class="hf-strip-main">
      <${Lamp} state=${mode === "checking" ? "live" : mode === "on" ? "go" : mode === "off" || mode === "error" ? "cut" : ""} />
      <b>Higgsfield credits</b>
      ${mode === "on" && html`<span>${higgs.credits != null ? html`<span class="mono">${fmtCredits(higgs.credits)}</span> remaining` : "connected"}<span class="faint"> · checked ${timeAgo(higgs.checkedAt) || "just now"}</span></span>`}
      ${mode === "checking" && html`<span class="muted">Checking…</span>`}
      ${mode === "idle" && html`<span class="muted">${last ? html`<span class="mono">${fmtCredits(last.credits)}</span> when last checked, ${timeAgo(last.at)}` : "Connect to see how many you have left. Checking is free."}</span>`}
      ${(mode === "off" || mode === "error") && html`<span class="muted">${copy.title}</span>`}
    </div>
    <div class="row">
      ${mode === "on" && html`<${Button} size="small" icon="refresh" onClick=${check}>Refresh<//>`}
      ${mode === "idle" && html`<${Button} size="small" kind="go" icon=${last ? "refresh" : "bolt"} onClick=${check}>${last ? "Refresh balance" : "Connect Higgsfield"}<//>`}
      ${mode === "checking" && html`<${Button} size="small" icon="stop" onClick=${task.stop}>Stop<//>`}
      ${(mode === "off" || mode === "error") && copy.canRetry && html`<${Button} size="small" icon="refresh" onClick=${() => { task.clearError(); check(); }}>Try again<//>`}
      ${details}
    </div>
  </section>`;
}
