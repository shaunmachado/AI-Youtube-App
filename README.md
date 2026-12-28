# Greenlight Studio

A studio for making YouTube videos with Claude and Higgsfield. Claude does the thinking
(angles, sourced research, scripts, shot lists, titles); Higgsfield makes the pictures, clips and
sound. Nothing is generated until you have seen a live quote and pressed Greenlight.

It runs as a private page on your Claude account. There are no API keys anywhere:

- **Claude** calls run on the Claude account of whoever has the page open.
- **Higgsfield** calls go through that person's own Higgsfield connector in Claude.
- **Projects** are saved privately per person by the page itself.

The full method the studio is built around is in [docs/plan.md](docs/plan.md).

## The six stages

| Stage | What happens | Cost |
| --- | --- | --- |
| 01 Idea | Claude pitches angles with a title, a first line and the evidence it found | Claude usage only |
| 02 Research | Web research into a claims table with sources, then an independent check. Sketches get a premise lab instead | Claude usage only |
| 03 Script | Outline, streamed draft, one-pass rewrites, opening options, review, earlier versions | Claude usage only |
| 04 Shots | The script becomes a shot list. Each shot is a card (free), a still, motion, dialogue or a hero shot, priced against the video's budget | Claude usage only |
| 05 Produce | Stills first, approve the keepers, then animate only those. Voice and music are optional. Every batch: live quote, Greenlight, then generate | Higgsfield credits |
| 06 Package | Titles, thumbnail ideas, description with chapters and sources, the AI disclosure answer, upload checklist, exports, and a post-mortem once the video is live | 1 credit per thumbnail |

The Channel bible (name, premise, audience, tone, visual style, rules) is read by every prompt.
The Credits view opens with the Higgsfield credits section: one button connects to your Higgsfield
connector and shows how many credits are left, your plan, and what that balance covers. The same
number sits on the Videos screen and in the top bar. Below it is the ledger of what was greenlit and
what Higgsfield actually charged. Reading the balance is free, and the first Higgsfield call of a
visit always waits for a click, because Claude may ask you to allow it.

## Layout

```
app/                 the page, exactly as it is published
  index.html
  css/               app.css (design system) plus one small file per group of stages
  fonts/             IBM Plex Sans, IBM Plex Mono, Barlow Condensed (OFL), vendored
  js/main.js         boot
  js/lib/            store, saving, Claude and Higgsfield wrappers, prices, prompts, exporters
  js/ui/             shared components and the app frame
  js/stages/         one file per screen
  js/vendor/         Preact + htm, vendored (no build step)
tests/               a mock viewer and click-through scenarios
docs/plan.md         the content plan
```

There is no build step. The page is plain ES modules.

## Checking a change

Needs Node 22, Google Chrome and `playwright-core` (set `PLAYWRIGHT_CORE` and `CHROME` if they are
not at the default paths in `tests/shoot.mjs`).

```
node tests/shoot.mjs tests/scenarios/smoke.mjs --out /tmp/gl/smoke
node tests/shoot.mjs tests/scenarios/write.mjs --out /tmp/gl/write            # Idea, Research, Script
node tests/shoot.mjs tests/scenarios/make.mjs  --out /tmp/gl/make             # Shots, Produce
node tests/shoot.mjs tests/scenarios/ship.mjs  --out /tmp/gl/ship             # Package, Channel bible
node tests/shoot.mjs tests/scenarios/credits.mjs --out /tmp/gl/credits         # Higgsfield credits section
```

Each run serves `app/`, injects a stand-in for Claude, Higgsfield and saving
(`tests/mock-claude.js`, answers in `tests/canned.js`), clicks through the screens, writes
screenshots to `--out` and exits non-zero on any console error or failed check. Add `--dark` for
the dark theme, `--width 700` for a narrow window, and `--mock '{...}'` for failure states, for
example `--mock '{"sampleError":"rate_limited"}'`, `--mock '{"mcpError":"server_not_connected"}'`,
`--mock '{"credits":3}'` or `--mock '{"caps":["db","user"]}'`. The scenarios list their own extra
cases at the top of each file. No test spends Higgsfield credits or calls Claude.

## Publishing

The page is a Claude artifact published from the files in `app/` on runtime contract 0.2.114. It
declares these capabilities and nothing else:

```json
{
  "sample": { "webSearch": true },
  "mcp": { "servers": [{ "server": "Higgsfield", "tools": ["balance", "estimate_image_cost", "estimate_video_cost", "estimate_audio_cost", "generate_image_batch", "generate_video_batch", "generate_audio_batch", "jobs_wait", "list_voices", "show_generation_by_ids", "upscale_video"] }] },
  "db": {},
  "user": {},
  "downloads": true,
  "tts": {}
}
```

To update it, ask Claude in this project to republish the app from `app/`. The page cannot load
remote images or call other sites, which is why finished pictures and clips open as links to
Higgsfield instead of appearing inline.

## Prices

Planning prices in `app/js/lib/pricing.js` are live quotes taken on 28 Dec 2026 on an Ultra plan.
They are only for planning: every batch is re-quoted by Higgsfield before the Greenlight dialog
opens, and the Credits view can refresh the whole table for free.
