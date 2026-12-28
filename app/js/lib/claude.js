// Asking Claude. Calls go through the viewer's own Claude account (the `sample` capability):
// there is no API key anywhere in this app. Each call is independent and memory-less, so every
// prompt carries its own instructions and data (see prompts.js).
//
// Calls are only ever made from a click. The first one in a view asks the viewer to allow it.

import { caps, whenCap } from "./caps.js";
import { getState, setState, toast } from "./store.js";
import { extractJSON, salvageJSON } from "./format.js";

export const MODEL_CHOICES = {
  fable: { label: "Claude Fable 5.2", hint: "The most capable model. Falls back to the best your plan allows.", opts: { model: "claude-fable-5-2", modelTier: "complex" } },
  best: { label: "Best available", hint: "The strongest tier your plan offers.", opts: { modelTier: "complex" } },
  balanced: { label: "Balanced", hint: "Faster and lighter on your usage limits.", opts: { modelTier: "default" } },
};

const BLOCKING = new Set(["not_granted", "sampling_disabled", "not_declared", "capability_disabled", "capability_removed"]);

/**
 * ask(prompt, options) -> { text, data, sources, truncated, searched, model }
 *   json    parse the reply as one JSON value into `data` (rejects { code: "invalid_json" } if it is not)
 *   search  let Claude search the web; `sources` then lists the pages it used
 *   light   a small job (titles, tags, prompt tweaks): may run on the balanced tier
 *   fresh   never replay a cached answer (use for Regenerate / Try again)
 *   onText  ({ text }) => void, the whole answer so far, for streaming
 *   signal  AbortSignal from runTask
 * Rejects with { code, message, text?, source: "claude" }.
 */
export async function ask(prompt, { json = false, search = false, light = false, fresh = false, onText, signal } = {}) {
  const sample = await whenCap("sample");
  if (!sample) {
    setState((s) => ({ ...s, claude: { ...s.claude, status: "off", reason: "unavailable" } }));
    throw { code: "unavailable", message: "Claude is not available in this view.", source: "claude" };
  }
  const settings = getState().settings;
  const choice = MODEL_CHOICES[light && settings.lightForSmallJobs ? "balanced" : settings.model] || MODEL_CHOICES.best;
  const options = { ...choice.opts };
  if (!light && ["low", "medium", "high"].includes(settings.effort)) options.effort = settings.effort;
  if (signal) options.signal = signal;
  if (onText) options.onText = onText;
  if (fresh) options.cache = false;
  const canSearch = !!(caps.limits && caps.limits.webSearch);
  const searched = search && canSearch;
  if (searched) options.webSearch = true;

  try {
    let result;
    if (json && !searched) {
      // sample.json never caches an unparseable reply, so "Try again" really asks again.
      try {
        const data = await sample.json(prompt, options);
        result = { text: "", data, sources: [], truncated: false };
      } catch (error) {
        // A long answer that was cut off is not valid JSON, but its complete items are worth keeping.
        const kept = error && error.code === "invalid_json" ? salvageJSON(error.text) : undefined;
        if (kept === undefined) throw error;
        result = { text: "", data: kept, sources: [], truncated: true, partial: true };
      }
    } else {
      const answer = await sample(prompt, options);
      result = { text: answer.text, sources: Array.isArray(answer.sources) ? answer.sources : [], truncated: !!answer.truncated, model: answer.modelApplied || answer.modelTierApplied || "" };
      if (json) {
        result.data = extractJSON(answer.text);
        if (result.data === undefined) {
          result.data = salvageJSON(answer.text);
          if (result.data === undefined) throw { code: "invalid_json", message: "The reply was not valid JSON.", text: answer.text };
          result.partial = true;
        }
      }
    }
    setState((s) => ({ ...s, claude: { status: "on", calls: s.claude.calls + 1, lastModel: result.model || s.claude.lastModel, reason: "" } }));
    if (result.partial) toast("Claude's answer was cut off before the end. What arrived was kept. Run it again if something is missing.", "hold");
    return { ...result, searched };
  } catch (error) {
    const code = error && error.code ? String(error.code) : "upstream_error";
    if (BLOCKING.has(code)) setState((s) => ({ ...s, claude: { ...s.claude, status: "off", reason: code } }));
    throw { code, message: (error && error.message) || "", text: error && error.text, reason: error && error.reason, source: "claude" };
  }
}

/** Viewer-facing words for a failed Claude call: { title, body, canRetry }. */
export function claudeErrorCopy(error) {
  switch (error && error.code) {
    case "unavailable":
      return { title: "Claude is not available here", body: "Open this studio inside Claude while signed in. Everything you have written is still here.", canRetry: false };
    case "not_granted":
      return { title: "Claude was not allowed for this studio", body: "You declined the prompt that lets this page use your Claude account. Reload the page and choose Allow to turn writing and research back on.", canRetry: false };
    case "sampling_disabled": case "not_declared": case "capability_disabled": case "capability_removed":
      return { title: "Claude is switched off for this view", body: "Your account or organization does not allow this page to ask Claude right now.", canRetry: false };
    case "rate_limited":
      return { title: error.reason === "usage_limit" ? "You have reached your Claude usage limit" : "Too many requests at once", body: error.reason === "usage_limit" ? "Try again when your limit resets, or switch the model to Balanced in Settings to use less." : "Wait a few seconds, then try again.", canRetry: true };
    case "session_expired":
      return { title: "You have been signed out", body: "Sign in to Claude again, then retry.", canRetry: true };
    case "refused":
      return { title: "Claude declined this request", body: "Sending the same thing again will get the same answer. Change the topic or wording and try again.", canRetry: false };
    case "prompt_too_large":
      return { title: "That is too much text for one request", body: "Shorten the script or research notes and try again.", canRetry: false };
    case "invalid_json": case "empty_completion":
      return { title: "The answer came back in the wrong shape", body: "Nothing was changed. Try again; if it keeps happening, ask for less at a time.", canRetry: true };
    case "web_search_unavailable":
      return { title: "Web search is not available in this view", body: "Claude can still answer from memory, but every fact will need a source you find yourself.", canRetry: true };
    default:
      return { title: "The request was interrupted", body: "A connection or service problem stopped the answer. Anything already written was kept. Try again.", canRetry: true };
  }
}
