// Walks the three writing stages (Idea, Research, Script) with the mock viewer and saves a
// screenshot at every step. Canned Claude replies come from tests/canned.js.
//
//   node tests/shoot.mjs tests/scenarios/write.mjs --out /tmp/gl/write [--dark]
//   ... --mock '{"sampleError":"rate_limited"}'   every Claude call fails: the error strips
//   ... --mock '{"caps":["db","user"]}'           Claude is off: buttons disabled and explained
//   ... --mock '{"search":false}'                 no web search: the "from memory" warnings
//
// The scenario throws when the stored data is not what a step should have produced. Its last part
// feeds every action a reply in the wrong shape and checks that nothing crashes or is kept unsafely.

export default async ({ page, shot, app }) => {
  const mock = await page.evaluate(() => window.__MOCK || {});
  const claudeOn = !mock.caps || mock.caps.includes("sample");
  const failing = !!mock.sampleError || !claudeOn;
  const searching = mock.search !== false;
  const size = page.viewportSize();

  const button = (name) => page.getByRole("button", { name, exact: true }).first();
  const click = async (name) => { await button(name).click(); await page.waitForTimeout(150); };
  const idle = async () => { await page.waitForFunction(() => !document.querySelector(".thinking"), null, { timeout: 15000 }); await page.waitForTimeout(200); };
  const check = (ok, message) => { if (!ok) throw new Error("check failed: " + message); };
  const project = async () => { const state = await app.state(); return state.projects[state.route.projectId]; };
  /** A screenshot of the whole stage, not only the part that fits the window. */
  const tall = async (name) => {
    const height = await page.evaluate(() => { const main = document.getElementById("main"); return main ? main.scrollHeight + 36 : 0; });
    await page.setViewportSize({ width: size.width, height: Math.max(size.height, Math.min(height, 6000)) });
    await page.waitForTimeout(150);
    await shot(name);
    await page.setViewportSize(size);
  };

  // Wait for saved projects to load (asked of the store, since the home screen can miss the update).
  for (let tries = 0; tries < 60 && (await app.state()).storage.mode === "loading"; tries++) await page.waitForTimeout(250);

  // ---- a new explainer, from the home screen ----
  await page.fill('input[placeholder^="e.g. why every keyboard"]', "why every keyboard still uses QWERTY");
  await click("Start explainer");
  await shot("01-idea-empty");

  if (failing) {
    // Claude is off or failing: show how each stage says so, using the example video for content.
    if (claudeOn) { await click("Pitch angles"); await idle(); }
    await shot("02-idea-" + (claudeOn ? "error" : "claude-off"));
    await app.example("research");
    if (claudeOn) { await click("Verify claims"); await idle(); }
    await tall("03-research-" + (claudeOn ? "error" : "claude-off"));
    await app.open("script");
    if (claudeOn) { await click("Tighten by 10%"); await idle(); }
    await tall("04-script-" + (claudeOn ? "error" : "claude-off"));
    const kept = await project();
    check(kept.script.text.includes("## Hook") && kept.script.versions.length === 0, "a failed pass must leave the script and its versions alone");
    return;
  }

  // ---- 01 idea ----
  await click("Pitch angles");
  await page.waitForSelector(".angle");
  await idle();
  await tall("02-idea-angles");
  let p = await project();
  check(p.idea.angles.length === 3, "three angles stored, got " + p.idea.angles.length);
  check(p.idea.angles[0].proofUrl.startsWith("https://") && p.idea.angles[0].inResults === searching && p.idea.angles[0].searched === searching, "the first proof link records whether it was in the search results");

  await click("Use this angle");
  p = await project();
  check(p.title === "QWERTY was never about speed" && p.idea.chosen === 0 && p.idea.promise && p.idea.hook, "choosing an angle fills title, promise and hook");
  await shot("03-idea-chosen");

  await page.evaluate(() => { window.__CANNED["idea-angles"] = { angles: [
    { title: "QWERTY was never about speed", hook: "Repeat.", promise: "A repeat that must be dropped.", why: "", proof: "", proof_url: "", visual: "", cost: "low", risk: "" },
    { title: "The typist who beat the machine and broke it", hook: "Fast typists were the bug.", promise: "How skill exposed a design flaw.", why: "A person, not a part.", proof: "No evidence found: this is a guess.", proof_url: "javascript:alert(1)", visual: "Hands at a typewriter, bars tangling.", cost: "high", risk: "Needs a named typist with a source." },
  ] }; });
  await click("More angles");
  await idle();
  p = await project();
  check(p.idea.angles.length === 4, "more angles appends only the new one, got " + p.idea.angles.length);
  check(p.idea.angles[3].proofUrl === "", "a link that is not https is dropped");
  await tall("04-idea-more");

  // ---- 02 research ----
  await app.open("research");
  await shot("05-research-empty");
  await click("Run research");
  await page.waitForSelector("table.claims");
  await idle();
  p = await project();
  check(p.research.claims.length === 4 && p.research.brief, "research stored a brief and four claims");
  check(p.research.claims[2].inResults === false && p.research.claims[0].inResults === searching && p.research.searched === searching, "claims record whether their link was among the pages read");
  await tall("06-research-claims");

  const ids = p.research.claims.map((claim) => claim.id);
  await page.evaluate((list) => { window.__CANNED["verify-claims"] = { checks: [
    { id: list[0], verdict: "supported", note: "Matches the patent record.", url: "https://en.wikipedia.org/wiki/QWERTY" },
    { id: list[1], verdict: "partly", note: "The sale was agreed in 1873; machines shipped in 1874.", url: "https://en.wikipedia.org/wiki/Sholes_and_Glidden_typewriter" },
    { id: list[2], verdict: "unsupported", note: "No such paper could be found under that title.", url: "" },
    { id: list[3], verdict: "unverifiable", note: "", url: "" },
    { id: "nobody", verdict: "supported", note: "An id that matches nothing is ignored.", url: "" },
  ] }; }, ids);
  await click("Verify claims");
  await idle();
  p = await project();
  check(p.research.claims[2].use === false && p.research.claims[2].check.verdict === "unsupported", "an unsupported claim is switched off");
  check(p.research.claims[1].use === true && p.research.verifiedAt > 0, "a partly right claim stays in use and the check time is stored");
  await page.locator(".claim-opened input").first().check();
  await click("Add a claim by hand");
  await page.fill('textarea[aria-label="New claim"]', "The Remington No. 2 of 1878 added a shift key.");
  await page.fill('input[aria-label="Source link for the new claim"]', "https://en.wikipedia.org/wiki/QWERTY");
  await page.fill('input[aria-label="Publisher of the new claim"]', "Wikipedia");
  await click("Add claim");
  await click("Done");
  await page.locator('button[aria-label="Edit source details"]').nth(1).click();
  p = await project();
  check(p.research.claims.length === 5 && p.research.claims[4].manual && p.research.claims[0].opened, "a hand-added claim and an opened source are stored");
  await tall("07-research-verified");

  // ---- 03 script ----
  await app.open("script");
  await shot("08-script-empty");
  await click("Outline");
  await page.waitForSelector(".outline-beat");
  await idle();
  await tall("09-script-outline");
  await click("Write draft");
  await page.waitForFunction(() => (document.getElementById("script-text") || {}).value);
  await idle();
  p = await project();
  check(p.script.text.startsWith("## Hook") && p.script.versions.length === 0, "the first draft is saved and there is nothing to snapshot yet");
  await tall("10-script-draft");

  await page.fill("#script-text", p.script.text + "\nA line I typed myself.");
  await click("Tighten by 10%");
  await idle();
  p = await project();
  check(p.script.versions.length === 1 && p.script.versions[0].text.includes("A line I typed myself."), "the pass snapshots what was typed before replacing it");
  check(!p.script.text.includes("A line I typed myself."), "the pass result replaced the script");
  check((await page.inputValue("#script-text")) === p.script.text, "the editor shows the new text");

  await click("Hook options");
  await page.waitForSelector(".hook-list");
  await idle();
  await click("Review");
  await page.waitForSelector(".issue-list");
  await idle();
  await tall("11-script-pass-hooks-review");
  await click("Use this opening");
  p = await project();
  check(p.script.text.startsWith("## Hook\nTwo metal bars slam together.") && p.script.text.includes("## The machine") && p.script.versions.length === 2, "a chosen opening replaces only the first section");
  await page.getByRole("button", { name: "Restore", exact: true }).last().click();
  await page.waitForTimeout(200);
  p = await project();
  check(p.script.text.includes("A line I typed myself."), "restoring brings the typed version back");
  await tall("12-script-restored");

  // Switching a cited claim off in Research renumbers the tags already in the script.
  await app.open("research");
  await page.locator(".claim-use input").first().uncheck();
  await page.waitForTimeout(200);
  p = await project();
  check(/NEEDS SOURCE/.test(p.script.text) && !/\[C4\]/.test(p.script.text), "tags follow the claims table when a claim is switched off");
  await app.open("script");
  await tall("13-script-after-claim-off");

  // ---- the example video on each stage ----
  await app.example("idea");
  await tall("14-example-idea");
  await app.open("research");
  await tall("15-example-research");
  await app.open("script");
  await tall("16-example-script");

  // ---- a sketch: premise lab instead of the fact file ----
  await app.run((s) => { const id = s.createProject({ format: "sketch", seed: "A medieval knight works the returns desk at a furniture store" }); s.openProject(id, "research"); });
  await page.waitForTimeout(250);
  await shot("17-sketch-premise-empty");
  await click("Build the premise");
  await page.waitForSelector(".beat-row");
  await idle();
  p = await project();
  check(p.research.premise.beats.length === 3 && p.research.premise.characters.length === 2, "the premise lab stored beats and characters");
  await tall("18-sketch-premise");
  await app.open("script");
  await click("Outline");
  await page.waitForSelector(".outline-beat");
  await idle();
  await click("Write draft");
  await page.waitForFunction(() => (document.getElementById("script-text") || {}).value);
  await idle();
  check(await button("Punch up").isVisible(), "sketches offer the punch-up pass");
  await tall("19-sketch-script");

  // ---- replies in the wrong shape: nothing may crash, and nothing unsafe may be kept ----
  await page.evaluate(() => {
    const canned = window.__CANNED;
    canned["idea-angles"] = { angles: [null, 7, { title: { nested: true }, hook: ["a"], proof_url: "http://insecure.example/x", cost: "enormous" },
      { title: "<img src=x onerror=alert(1)>", hook: "<script>alert(1)</script>", promise: 5, proof_url: "https://example.org/ok", cost: "LOW" }] };
    canned["research-brief"] = { summary: ["not", "a", "string"], claims: [null, "text", { claim: "<b>bold</b> claim", url: "javascript:alert(1)", confidence: "certain", kind: 5 }, { claim: "" }], gaps: "none" };
    canned["verify-claims"] = { checks: "nope" };
    canned["script-outline"] = { beats: [null, { title: 5, seconds: "lots", points: "one" }, { title: "Real beat", seconds: -4, points: [null, { a: 1 }, "point"] }] };
    canned["script-draft"] = "";
    canned["script-pass"] = "   ";
    canned["hook-options"] = ["just a string", { text: null }, 5];
    canned["script-review"] = { verdict: null, scores: "high", issues: [{ kind: "nonsense", quote: 5, problem: "Something is off.", fix: null }, null] };
  });
  await app.run((s) => { const id = s.createProject({ format: "explainer", seed: "replies in the wrong shape" }); s.openProject(id, "idea"); });
  await page.waitForTimeout(250);
  await click("Pitch angles");
  await idle();
  p = await project();
  check(p.idea.angles.length === 1 && p.idea.angles[0].title.startsWith("<img") && p.idea.angles[0].cost === "low" && p.idea.angles[0].promise === "5", "only the one usable angle is kept, as text");
  check((await page.locator(".angle img, .angle script").count()) === 0, "markup in a reply is shown as text, never as elements");
  await tall("20-odd-idea");
  await app.open("research");
  await click("Run research");
  await idle();
  p = await project();
  check(p.research.claims.length === 1 && p.research.claims[0].url === "" && p.research.claims[0].confidence === "medium" && p.research.brief === "", "odd claims are dropped or cleaned");
  await click("Verify claims");
  await idle();
  check((await project()).research.verifiedAt === 0, "a check with no verdicts changes nothing");
  await tall("21-odd-research");
  await app.open("script");
  await click("Outline");
  await idle();
  p = await project();
  check(p.script.outline.length === 2 && p.script.outline[0].title === "5" && p.script.outline[1].seconds === 0 && p.script.outline[1].points.length === 1, "odd beats are cleaned");
  await click("Write draft");
  await idle();
  check((await project()).script.text === "", "an empty draft is not saved");
  await page.fill("#script-text", "## Hook\nMy own words, typed by hand.\n\n## Middle\nMore of my own words.");
  await click("Tighten by 10%");
  await idle();
  p = await project();
  check(p.script.text.includes("My own words") && p.script.versions.length === 0, "an empty rewrite leaves the typed script alone");
  await click("Hook options");
  await idle();
  await click("Review");
  await idle();
  p = await project();
  check(p.script.hooks.length === 1 && p.script.review.issues.length === 1 && p.script.review.scores.hook === 0 && p.script.review.issues[0].kind === "unclear", "odd hooks and review notes are cleaned");
  await tall("22-odd-script");
};
