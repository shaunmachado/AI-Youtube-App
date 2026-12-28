// A finished example video, loaded only when the viewer asks for it on the home screen.
// It is ordinary project data and shows what each stage holds when it is filled in.
// Nothing in it has been generated: making its pictures would cost about 25 credits.

const claim = (id, text, publisher, url, extra = {}) => ({
  id, claim: text, quote: "", url, publisher, date: "", kind: "secondary", confidence: "high", note: "", use: true, opened: false, inResults: true, check: null, ...extra,
});
const shot = (n, section, line, seconds, visual, treatment, priority, imagePrompt, motionPrompt = "", useCase = "illustration") => ({
  id: "ex" + n, n, section, line, seconds, visual, treatment, priority, useCase, imagePrompt, motionPrompt, why: "", clipSec: 5, still: null, clip: null,
});

export const EXAMPLE_PROJECT = {
  kind: "project", id: "example", title: "QWERTY was never about speed", format: "short", targetSec: 45, aspect: "9:16", budget: 60,
  createdAt: 0, updatedAt: 0,
  idea: {
    seed: "why every keyboard still uses QWERTY",
    angles: [
      { id: "a1", title: "QWERTY was never about speed", hook: "The keyboard under your thumbs was designed for a machine that no longer exists.", promise: "In 45 seconds you will know why the layout looks random and why it never changed.", why: "Everyone has typed on one and almost nobody knows the reason. The answer is short and visual.", proof: "Example project: no search was run.", proofUrl: "", visual: "Flat paper-cut illustrations of typewriter parts, one moving shot of type bars colliding.", cost: "low", risk: "The popular jam story is partly disputed, so the script has to say so." },
      { id: "a2", title: "The keyboard war nobody remembers", hook: "In 1936 a professor patented a better keyboard. You have never used it.", promise: "Why the challenger to QWERTY lost.", why: "A clear rival and a clear loser.", proof: "Example project: no search was run.", proofUrl: "", visual: "Split-screen layouts.", cost: "low", risk: "The evidence that Dvorak is faster is contested." },
    ],
    chosen: 0,
    promise: "In 45 seconds you will know why the layout looks random and why it never changed.",
    hook: "The keyboard under your thumbs was designed for a machine that no longer exists.",
  },
  research: {
    brief: "QWERTY comes from the Sholes and Glidden typewriter of the 1870s. The usual explanation is that common letter pairs were separated so the type bars would not jam, though historians dispute how much that drove the design. What is not disputed is why it stayed: Remington sold the machines, typists trained on them, and by the time better-argued layouts appeared the cost of switching was higher than the gain.",
    angle: "The layout survived its own reason for existing.",
    counterpoint: "Some researchers argue the layout was shaped by telegraph operators rather than by jamming, and economists disagree about whether Dvorak is really faster.",
    claims: [
      claim("c1", "The QWERTY layout was developed by Christopher Latham Sholes for his typewriter in the early 1870s.", "Wikipedia: QWERTY", "https://en.wikipedia.org/wiki/QWERTY"),
      claim("c2", "Sholes sold the design to E. Remington and Sons in 1873, and the Sholes and Glidden typewriter went on sale in 1874.", "Wikipedia: Sholes and Glidden typewriter", "https://en.wikipedia.org/wiki/Sholes_and_Glidden_typewriter"),
      claim("c3", "A common explanation is that frequently paired letters were placed apart so neighbouring type bars would not clash and jam; this explanation is disputed.", "Wikipedia: QWERTY", "https://en.wikipedia.org/wiki/QWERTY", { confidence: "medium", note: "State it as the common explanation, not as settled fact." }),
      claim("c4", "The Remington No. 2 of 1878 added a shift key for lower case and made the layout a commercial success.", "Wikipedia: QWERTY", "https://en.wikipedia.org/wiki/QWERTY"),
      claim("c5", "August Dvorak and William Dealey patented the Dvorak layout in 1936 as a more efficient alternative.", "Wikipedia: Dvorak keyboard layout", "https://en.wikipedia.org/wiki/Dvorak_keyboard_layout"),
      claim("c6", "Economists use QWERTY as the textbook example of path dependence: an early standard that persists because switching costs more than staying.", "Wikipedia: Path dependence", "https://en.wikipedia.org/wiki/Path_dependence", { confidence: "medium" }),
    ],
    sources: [], questions: ["Find a primary source for the 1873 sale before publishing."], searched: false, verifiedAt: 0, premise: null,
  },
  script: {
    outline: [
      { title: "Hook", purpose: "Confirm the title and open the question.", seconds: 6, points: ["Designed for a machine that no longer exists"] },
      { title: "The machine", purpose: "Show the jam problem.", seconds: 14, points: ["[C1] Sholes, early 1870s", "[C3] letter pairs apart, disputed"] },
      { title: "Why it stuck", purpose: "The real answer: adoption.", seconds: 17, points: ["[C2] Remington 1873", "[C4] 1878 shift key", "[C5] Dvorak 1936", "[C6] path dependence"] },
      { title: "Loop", purpose: "Hand back to the first line.", seconds: 8, points: [] },
    ],
    text: "## Hook\nThe keyboard under your thumbs was designed for a machine that no longer exists.\n\n## The machine\nIn the early 1870s Christopher Sholes was building a typewriter. [C1] Each key swung a metal bar up to hit the page.\n[Type bars swing up and collide]\nThe usual story is that he moved common letter pairs apart so those bars would stop crashing into each other. Historians still argue about that. [C3]\n\n## Why it stuck\nWhat nobody argues about is what happened next. Remington bought the design in 1873 and sold it to the world. [C2] By 1878 typists were training on it. [C4]\nA rival layout arrived in 1936, built for speed. [C5] It lost. Not because it was worse, but because everyone already knew this one. [C6]\n\n## Loop\nThe bars are gone. The jams are gone. The layout stayed. Which is why the keyboard under your thumbs",
    versions: [], review: null, hooks: [], missing: [],
  },
  shots: {
    notes: "Seven shots: one hero-free plan, two moving shots where motion carries the idea.",
    list: [
      shot(1, "Hook", "The keyboard under your thumbs was designed for a machine that no longer exists.", 5, "A phone keyboard that dissolves into an 1870s typewriter keyboard.", "motion", 1, "Close view of a phone keyboard seen from above, paper-cut collage style, the lower half of the frame turning into brass typewriter keys on a dark wood desk, warm side light, vertical framing", "The glass keys sink and brass typewriter keys rise in their place, slow push in, soft mechanical clicks, no music, no subtitles"),
      shot(2, "The machine", "In the early 1870s Christopher Sholes was building a typewriter.", 4, "A workshop bench with a half-built typewriter.", "still", 2, "A cluttered 1870s workshop bench with a half-assembled typewriter, hand tools and drawings, paper-cut collage style, window light from the left, vertical framing", "", "places"),
      shot(3, "The machine", "Each key swung a metal bar up to hit the page.", 4, "Side view of one type bar rising to strike paper.", "still", 2, "Side view cutaway of a single typewriter type bar rising toward a sheet of paper, paper-cut collage style, strong diagonal, plain dark background, vertical framing"),
      shot(4, "The machine", "He moved common letter pairs apart so those bars would stop crashing into each other.", 6, "Two type bars swing up and collide, then a rearranged pair passes cleanly.", "motion", 1, "Two metal typewriter type bars about to collide at the centre of the frame, paper-cut collage style, sparks drawn as small paper triangles, dark background, vertical framing", "The two bars swing up and clash at the centre, then fall back, camera stays level, sharp metallic clack, no music, no subtitles"),
      shot(5, "Why it stuck", "Remington bought the design in 1873 and sold it to the world.", 5, "A timeline card: 1873, 1874, 1878.", "card", 2, ""),
      shot(6, "Why it stuck", "A rival layout arrived in 1936, built for speed. It lost.", 7, "Two keyboards side by side, one fading out.", "still", 2, "Two typewriter keyboards side by side seen from above, the right one faded and dusty, paper-cut collage style, even overhead light, vertical framing"),
      shot(7, "Loop", "The bars are gone. The jams are gone. The layout stayed.", 8, "The typewriter keys turning back into the phone keyboard from shot 1.", "still", 3, "Brass typewriter keys in the upper half of the frame becoming a phone keyboard in the lower half, paper-cut collage style, warm side light, vertical framing"),
    ],
  },
  audio: { mode: "own", voiceId: "", voiceName: "", voiceType: "preset", takes: [], music: null },
  pack: {
    titles: [{ title: "QWERTY was never about speed", angle: "contradiction" }, { title: "Your keyboard is 150 years out of date", angle: "number" }, { title: "Why QWERTY never changed", angle: "plain statement" }],
    title: "QWERTY was never about speed",
    thumbs: [{ id: "t1", concept: "Two type bars colliding, with empty space above for text.", text: "NOT SPEED", prompt: "Two metal typewriter type bars colliding in the lower half of the frame, paper-cut collage style, dark background, clear empty space in the upper third", asset: null }],
    description: "QWERTY was not designed to make you type faster. Here is where the layout came from and why it never changed.\n\nSources\nWikipedia: QWERTY https://en.wikipedia.org/wiki/QWERTY\nWikipedia: Sholes and Glidden typewriter https://en.wikipedia.org/wiki/Sholes_and_Glidden_typewriter\nWikipedia: Dvorak keyboard layout https://en.wikipedia.org/wiki/Dvorak_keyboard_layout\n\nVisuals made with AI tools. Script and narration are my own.",
    tags: "qwerty, keyboard history, typewriter, dvorak, why qwerty", pinned: "Have you ever tried another layout? Did you last a week?", disclosure: null, checks: {},
  },
  learn: { metrics: {}, notes: "" },
};
