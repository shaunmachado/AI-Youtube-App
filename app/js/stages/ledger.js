// Credits: what has been spent through the studio, on which video, and what things cost.

import { html } from "../vendor/preact-htm.js";
import { useStore, useTask, spentThisMonth, openProject } from "../lib/store.js";
import { refreshBalance, quote } from "../lib/higgs.js";
import { IMAGE_TIERS, VIDEO_TIERS, AUDIO, PRICES_AS_OF, priceKey, stillPrice, clipPrice, dollars, UPSCALE_PER_5S } from "../lib/pricing.js";
import { updateSettings } from "../lib/store.js";
import { fmtCredits, timeAgo } from "../lib/format.js";
import { Button, Card, Credits, Stat, Empty, Thinking, TaskError, Tag } from "../ui/kit.js";

export function LedgerView() {
  const ledger = useStore((s) => s.ledger);
  const projects = useStore((s) => s.projects);
  const higgs = useStore((s) => s.higgs);
  const settings = useStore((s) => s.settings);
  const balance = useTask("higgs:balance");
  const prices = useTask("higgs:prices");
  const month = spentThisMonth(ledger);
  const total = ledger.reduce((sum, row) => sum + (Number(row.credits) || 0), 0);
  const overAlarm = settings.monthlyCap > 0 && month >= settings.monthlyCap;

  const refreshPrices = () => prices.run("Asking Higgsfield for live prices", async ({ signal, note }) => {
    const next = {};
    const jobs = [
      ...Object.entries(IMAGE_TIERS).map(([key, tier]) => ["img", key, "image", { model: tier.model, aspect_ratio: "16:9", use_case: "film_story", ...tier.params }]),
      ...Object.entries(VIDEO_TIERS).map(([key, tier]) => ["vid", key, "video", { model: tier.model, duration: 5, aspect_ratio: "16:9", ...tier.params }]),
    ];
    for (const [kind, key, tool, params] of jobs) {
      note((kind === "img" ? IMAGE_TIERS[key] : VIDEO_TIERS[key]).label);
      const answer = await quote(tool, params, { signal });
      next[priceKey(kind, key, "16:9")] = { credits: answer.credits, at: Date.now() };
    }
    updateSettings((s) => ({ prices: { ...s.prices, ...next } }));
  });
  const live = (kind, key) => settings.prices[priceKey(kind, key, "16:9")];

  return html`<div class="page">
    <header class="page-head">
      <div class="titles">
        <div class="eyebrow">Studio</div>
        <h1>Credits</h1>
        <p class="lede">Every Higgsfield batch started from this studio is logged here with its quote and what your balance actually dropped by. Quotes and balance checks are free.</p>
      </div>
      <div class="actions">
        <${Button} icon="refresh" busy=${balance.running} onClick=${() => balance.run("Checking Higgsfield", ({ signal }) => refreshBalance({ signal }))}>Check balance<//>
      </div>
    </header>
    <${TaskError} task=${balance} />
    ${overAlarm && html`<div class="note hold"><b>Monthly alarm reached.</b> ${fmtCredits(month)} credits spent this month against an alarm of ${fmtCredits(settings.monthlyCap)}.</div>`}

    <div class="statrow">
      <${Stat} k="Balance" v=${higgs.credits != null ? fmtCredits(higgs.credits) : "–"} s=${higgs.checkedAt ? "checked " + timeAgo(higgs.checkedAt) + (higgs.plan ? " · " + higgs.plan + " plan" : "") : "not checked yet"} />
      <${Stat} k="Spent this month" v=${fmtCredits(month)} s=${"about $" + dollars(month).toFixed(2)} />
      <${Stat} k="Spent in total" v=${fmtCredits(total)} s=${ledger.length + (ledger.length === 1 ? " batch" : " batches")} />
      <${Stat} k="Videos" v=${Object.keys(projects).length} s=${Object.keys(projects).length ? "avg " + fmtCredits(total / Math.max(1, Object.keys(projects).length)) + " credits each" : ""} />
    </div>

    <${Card} title="Batches" flush>
      ${ledger.length === 0
        ? html`<div style=${{ padding: "16px" }}><${Empty} title="Nothing spent yet">Batches appear here the moment you greenlight them in the Produce or Package stage.<//></div>`
        : html`<table class="table">
            <thead><tr><th>When</th><th>Video</th><th>What</th><th class="num">Items</th><th class="num">Quoted</th><th class="num">Balance drop</th></tr></thead>
            <tbody>${ledger.slice(0, 80).map((row) => {
              const project = projects[row.projectId];
              return html`<tr key=${row.id}>
                <td class="faint">${timeAgo(row.at)}</td>
                <td>${project ? html`<a href="#" onClick=${(e) => { e.preventDefault(); openProject(project.id, "produce"); }}>${project.title || "Untitled video"}</a>` : html`<span class="faint">deleted video</span>`}</td>
                <td>${row.what}</td>
                <td class="num mono">${row.jobs || 0}</td>
                <td class="num"><${Credits} n=${row.credits} /></td>
                <td class="num">${row.charged != null ? html`<${Credits} n=${row.charged} />` : html`<span class="faint">–</span>`}</td>
              </tr>`;
            })}</tbody>
          </table>`}
    <//>

    <${Card} title="What things cost" actions=${html`<${Button} size="small" icon="refresh" busy=${prices.running} onClick=${refreshPrices}>Get live quotes<//>`} flush>
      <div style=${{ padding: prices.running || prices.error ? "12px 16px 0" : 0 }}><${Thinking} task=${prices} /><${TaskError} task=${prices} onRetry=${refreshPrices} /></div>
      <table class="table">
        <thead><tr><th>Use</th><th>Model</th><th>What it is for</th><th class="num">Credits</th><th></th></tr></thead>
        <tbody>
          ${Object.entries(IMAGE_TIERS).map(([key, tier]) => html`<tr><td><b>${tier.label} still</b></td><td class="mono">${tier.model}</td><td class="muted">${tier.blurb}</td>
            <td class="num"><${Credits} n=${stillPrice(settings, key, "16:9")} /></td><td>${live("img", key) ? html`<${Tag} kind="go">live<//>` : html`<${Tag}>${PRICES_AS_OF}<//>`}</td></tr>`)}
          ${Object.entries(VIDEO_TIERS).map(([key, tier]) => html`<tr><td><b>${tier.label}</b>, 5 s</td><td class="mono">${tier.model}</td><td class="muted">${tier.blurb}</td>
            <td class="num"><${Credits} n=${clipPrice(settings, key, 5, "16:9")} /></td><td>${live("vid", key) ? html`<${Tag} kind="go">live<//>` : html`<${Tag}>${PRICES_AS_OF}<//>`}</td></tr>`)}
          <tr><td><b>Narration</b>, 130 words</td><td class="mono">${AUDIO.voice.model}</td><td class="muted">About 50 seconds of speech. Recording your own voice is free and safer for monetisation.</td><td class="num"><${Credits} n=${AUDIO.voice.perWord * 130} approx /></td><td><${Tag}>${PRICES_AS_OF}<//></td></tr>
          <tr><td><b>Music bed</b>, 60 s</td><td class="mono">${AUDIO.music.model}</td><td class="muted">Instrumental under narration.</td><td class="num"><${Credits} n=${AUDIO.music.perSecond * 60} approx /></td><td><${Tag}>${PRICES_AS_OF}<//></td></tr>
          <tr><td><b>Upscale</b> a 5 s clip to 1080p</td><td class="mono">topaz</td><td class="muted">Make clips at 720p and upscale only the keepers: a native 1080p Hero clip costs about 80.</td><td class="num"><${Credits} n=${UPSCALE_PER_5S} approx /></td><td><${Tag}>${PRICES_AS_OF}<//></td></tr>
        </tbody>
      </table>
    <//>
  </div>`;
}
