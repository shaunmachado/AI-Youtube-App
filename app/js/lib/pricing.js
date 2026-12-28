// What things cost on Higgsfield, and which model each kind of shot uses.
// The numbers here are quotes taken from a live Higgsfield account on 2026-12-28. They are only
// planning defaults: before anything is generated the studio asks Higgsfield for a live quote
// (quotes are free) and that is the number shown on the Greenlight button.

export const PRICES_AS_OF = "28 Dec 2026";

/** Image tiers, cheapest first. `use_case` is added per shot so `auto` can pick the model. */
export const IMAGE_TIERS = {
  draft: { label: "Draft", model: "z_image", params: {}, credits: 0.15, blurb: "Rough and very cheap. Use it to check a composition before paying for a keeper." },
  lean: { label: "Lean", model: "seedream_5_0_flash", params: { resolution: "1k" }, credits: 0.5, blurb: "Good 1K stills at half a credit. Fine for anything that moves in the edit." },
  standard: { label: "Standard", model: "auto", params: {}, credits: 1, blurb: "Higgsfield picks its best model for the kind of picture. Use for keepers and thumbnails." },
};

/** Video tiers. `per5` is the quoted price of a 5 second 16:9 clip; price scales with seconds. */
export const VIDEO_TIERS = {
  preview: { label: "Preview", model: "grok_video_v15_lite", params: { resolution: "480p" }, per5: 5, min: 1, max: 15, start: true, blurb: "480p test of a motion idea." },
  motion: { label: "Motion", model: "kling3_0_turbo", params: { resolution: "720p" }, per5: 7.5, min: 3, max: 15, start: true, blurb: "Animates an approved still. Silent, 720p." },
  sound: { label: "Motion with sound", model: "seedance_2_6_flash", params: { resolution: "720p" }, per5: 7.5, min: 4, max: 30, start: true, seedance: true, blurb: "Animates a still with native sound effects." },
  talk: { label: "Dialogue", model: "magi_2", params: { resolution: "1080p" }, per5: 12.5, min: 4, max: 30, start: true, blurb: "Characters speaking on camera, with voices, at 1080p." },
  hero: { label: "Hero", model: "seedance_2_6", params: { resolution: "720p" }, per5: 35, min: 4, max: 30, start: true, seedance: true, blurb: "The top model. Five times the price of Motion, so ration it." },
};

/** What a shot is. Every shot in the list has exactly one treatment. */
export const TREATMENTS = {
  card: { label: "Card", lamp: "", still: false, video: null, blurb: "Text, a chart or a screen capture you make in the editor. Costs nothing." },
  still: { label: "Still", lamp: "", still: true, video: null, blurb: "One image, given a slow push or pan in the edit." },
  motion: { label: "Motion", lamp: "", still: true, video: "motion", blurb: "The approved still, animated for a few seconds on a fast model." },
  talk: { label: "Dialogue", lamp: "", still: true, video: "talk", blurb: "A character speaks to camera or to another character." },
  hero: { label: "Hero", lamp: "", still: true, video: "hero", blurb: "The one or two shots the video is remembered for." },
};
export const TREATMENT_ORDER = ["card", "still", "motion", "talk", "hero"];

export const AUDIO = {
  voice: { label: "Narration", model: "seed_audio", perWord: 5.3 / 130 },
  music: { label: "Music bed", model: "elevenlabs_music_v2_5", perSecond: 8.72 / 60 },
  sfx: { label: "Sound effect", model: "mirelo_text_to_sfx_2", each: 1.4 },
};

export const UPSCALE_PER_5S = 3; // Topaz to 1080p, against 80 for a native 1080p hero clip

const liveOr = (settings, key, fallback) => {
  const live = settings && settings.prices && settings.prices[key];
  return live && Number.isFinite(live.credits) ? live.credits : fallback;
};
export const priceKey = (kind, tier, aspect) => kind + ":" + tier + ":" + (aspect || "16:9");

export function stillPrice(settings, tierKey, aspect) {
  const tier = IMAGE_TIERS[tierKey] || IMAGE_TIERS.standard;
  return liveOr(settings, priceKey("img", tierKey, aspect), tier.credits);
}
export function clipPrice(settings, tierKey, seconds, aspect) {
  const tier = VIDEO_TIERS[tierKey];
  if (!tier) return 0;
  const per5 = liveOr(settings, priceKey("vid", tierKey, aspect), tier.per5);
  return (per5 / 5) * clipSeconds(tierKey, seconds);
}
/** Clips are kept short on purpose: one action, one camera move. */
export function clipSeconds(tierKey, seconds) {
  const tier = VIDEO_TIERS[tierKey];
  const wanted = Math.round(Number(seconds) || 5);
  return Math.min(tier ? tier.max : 15, Math.max(tier ? Math.max(tier.min, 4) : 4, Math.min(wanted, 8)));
}

/** Planned credits for one shot: { still, clip, total }. */
export function shotCost(shot, settings, aspect) {
  const treatment = TREATMENTS[shot.treatment] || TREATMENTS.still;
  const still = treatment.still ? stillPrice(settings, shot.stillTier || settings.stillTier, aspect) : 0;
  const clip = treatment.video ? clipPrice(settings, treatment.video, shot.clipSec || 5, aspect) : 0;
  return { still, clip, total: still + clip };
}
/** Planned credits for a whole shot list, and how much of that is already made. */
export function planCost(shots, settings, aspect) {
  let total = 0, stills = 0, clips = 0, done = 0;
  const byTreatment = {};
  for (const shot of shots) {
    const cost = shotCost(shot, settings, aspect);
    total += cost.total; stills += cost.still; clips += cost.clip;
    byTreatment[shot.treatment] = (byTreatment[shot.treatment] || 0) + 1;
    if (shot.still && shot.still.status === "completed") done += cost.still;
    if (shot.clip && shot.clip.status === "completed") done += cost.clip;
  }
  return { total, stills, clips, done, byTreatment };
}

/** Cheapest change that saves the most: used by "Fit to budget". Returns a new shot list. */
export function fitToBudget(shots, settings, aspect, cap) {
  const list = shots.map((shot) => ({ ...shot }));
  const down = { hero: "motion", talk: "motion", motion: "still" };
  const cost = () => planCost(list, settings, aspect).total;
  let guard = 400;
  while (cost() > cap && guard-- > 0) {
    // Lowest-priority shots lose their upgrade first; among equals, the most expensive one.
    const candidates = list.filter((shot) => down[shot.treatment] && !(shot.clip && shot.clip.jobId))
      .sort((a, b) => (b.priority || 2) - (a.priority || 2) || shotCost(b, settings, aspect).total - shotCost(a, settings, aspect).total);
    if (!candidates.length) break;
    candidates[0].treatment = down[candidates[0].treatment];
  }
  return list;
}

export const narrationCredits = (words) => words * AUDIO.voice.perWord;
export const musicCredits = (seconds) => seconds * AUDIO.music.perSecond;
export const dollars = (credits, perCredit = 0.043) => credits * perCredit; // Ultra plan: $129 for 3,000 credits
