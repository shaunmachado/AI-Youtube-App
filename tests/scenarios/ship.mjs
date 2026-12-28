// The channel bible and the Package stage, end to end against the mock viewer.
//
//   node tests/shoot.mjs tests/scenarios/ship.mjs --out /tmp/gl/ship [--dark]
//
// With --mock '{"sampleError":"not_granted"}', '{"mcpError":"server_not_connected"}' or
// '{"caps":["db","user"]}' it walks the failure and switched-off states instead, and with
// --mock '{"ship":"edges"}' the three awkward moments of a spend: Higgsfield asking which
// balance pays, a connection that drops mid-submit, and a balance that does not cover the batch.

const expect = (condition, message) => { if (!condition) throw new Error("expected " + message); };
const LONG_SCRIPT = [
  "## Hook", "word ".repeat(60),
  "## The machine", "word ".repeat(200) + "[C1]",
  "## Why it stuck", "word ".repeat(300) + "[C2]",
  "## The rival", "word ".repeat(250),
  "## Loop", "word ".repeat(20),
].join("\n\n");

export default async ({ page, shot, app, calls }) => {
  const mock = await page.evaluate(() => window.__MOCK || {});
  const noClaude = Array.isArray(mock.caps) && !mock.caps.includes("sample");
  const type = async (selector, text) => { await page.fill(selector, text); await page.locator(selector).blur(); await page.waitForTimeout(80); };
  const project = async () => { const s = await app.state(); return s.projects[s.route.projectId]; };
  // Toasts are checked once (shot 10); elsewhere they are hidden so they do not cover the page.
  await page.addStyleTag({ content: "body.quiet .toasts { display: none; }" });
  const quiet = (on) => page.evaluate((value) => document.body.classList.toggle("quiet", value), on);
  await quiet(true);
  // The page scrolls inside #main, so a "full page" shot needs a viewport as tall as the content.
  const tall = async (name) => {
    const size = page.viewportSize();
    const height = await page.evaluate(() => document.getElementById("main").scrollHeight + 40);
    await page.setViewportSize({ width: size.width, height: Math.min(Math.max(height, size.height), 6000) });
    await page.waitForTimeout(120);
    await shot(name);
    await page.setViewportSize(size);
    await page.waitForTimeout(80);
  };


  const mcpOff = Array.isArray(mock.caps) && !mock.caps.includes("mcp");
  if (mock.ship === "edges") return edges({ page, shot, app, calls });
  if (noClaude || mcpOff || mock.sampleError || mock.mcpError) return troubled({ page, shot, tall, app, mock, noClaude, mcpOff, type });

  // ---- channel bible ----
  await app.view("channel");
  await shot("01-channel-empty");

  // Something the creator wrote first, to prove a draft never overwrites it without asking.
  await type('textarea[aria-label="Tone"]', "Deadpan. I never raise my voice.");
  await page.click('button:has-text("Draft it with Claude"), button:has-text("Draft again with Claude")');
  await page.fill('textarea[aria-label^="What do you know"]', "The history of everyday objects. I collect old manuals.");
  await page.fill('input[aria-label="Who is it for?"]', "People who read the plaque at the museum");
  await page.click('.seg[aria-label="Informative, funny or both?"] button:has-text("Informative")');
  await page.fill('textarea[aria-label="How should it look?"]', "Cut paper on a desk, warm lamp light");
  await page.fill('input[aria-label="Anything off limits?"]', "No real people");
  await shot("02-channel-interview");
  await page.click('button:has-text("Draft my channel bible")');
  await page.waitForSelector('text=Claude\'s draft');
  await shot("03-channel-draft");
  let state = await app.state();
  expect(state.channel.premise === "", "the draft not to touch the bible before it is applied");
  expect(state.channel.draft && state.channel.draft.premise, "a saved draft");

  await page.click('.cb-draft-row:has-text("Premise") button:has-text("Apply")');
  await page.click('button:has-text("Apply all")');
  await page.waitForSelector('text=Replace what you already wrote?');
  await shot("04-channel-apply-asks");
  await page.click('.dialog button:has-text("Cancel")');
  await page.waitForTimeout(200);
  state = await app.state();
  expect(state.channel.tone === "Deadpan. I never raise my voice.", "my own tone to be kept");
  expect(state.channel.premise && state.channel.style && state.channel.name === "Small Print", "the empty fields to be filled from the draft");
  expect(state.channel.ideas.length === 5, "five first-video ideas");
  await tall("05-channel-applied");

  await page.click('.cb-ideas li:first-child button');
  await page.waitForTimeout(300);
  state = await app.state();
  expect(state.route.view === "project" && state.route.stage === "idea", "a first-video idea to open the Idea stage");
  expect(state.projects[state.route.projectId].idea.seed === "Why QWERTY never changed", "the idea to become the seed");

  // ---- package: empty, then written by Claude ----
  await app.example("package");
  await app.run((s) => s.updateProject(s.getState().route.projectId, (d) => { d.pack = { titles: [], title: "", thumbs: [], description: "", tags: "", pinned: "", disclosure: null, checks: {} }; }));
  await page.waitForTimeout(200);
  await tall("06-package-empty");
  await page.click('button:has-text("Write the package")');
  await page.waitForSelector(".pk-title");
  await tall("07-package-written");
  let p = await project();
  expect(p.pack.titles.length === 4 && p.pack.thumbs.length === 2 && p.pack.description && p.pack.tags.includes("qwerty") && p.pack.pinned, "the package to be filled from Claude's reply");

  // ---- titles ----
  await page.click('.pk-title:nth-child(2) .pk-pick');
  await page.click('.pk-title:nth-child(3) .pk-ab');
  await page.click('.pk-title:nth-child(4) .pk-ab');
  await type('.pk-title:nth-child(1) input', "QWERTY was never about speed, and here is the long reason why it stayed");
  await page.waitForTimeout(150);
  await shot("08-titles");
  p = await project();
  expect(p.pack.title === "Your keyboard is 150 years out of date", "the second title to be the main title");
  expect(p.pack.titles.filter((t) => t.alt).length === 2, "two alternates");
  await page.click('button:has-text("Rename the video to match")');
  await page.waitForTimeout(150);
  expect((await project()).title === "Your keyboard is 150 years out of date", "the video to be renamed");

  // ---- one thumbnail: quote, greenlight, generate ----
  await page.click('.pk-thumb:nth-child(1) .check input');
  await page.click('button:has-text("Get a quote for 1 thumbnail")');
  await page.waitForSelector('button:has-text("Greenlight ·")');
  await shot("09-thumbnail-greenlight");
  expect(!(await calls()).some((c) => c.tool === "generate_image_batch"), "nothing to be generated before the greenlight");
  await page.click('button:has-text("Greenlight ·")');
  await page.waitForSelector('text=Open thumbnail');
  await page.waitForTimeout(300);
  await page.click('.pk-thumb:nth-child(1) .pk-keep');
  await page.locator(".pk-thumbs").scrollIntoViewIfNeeded();
  await quiet(false);
  await shot("10-thumbnail-ready");
  await quiet(true);
  p = await project();
  expect(p.pack.thumbs[0].asset.status === "completed" && p.pack.thumbs[0].asset.approved, "a finished, kept thumbnail");
  expect(p.pack.thumbs[1].asset === null, "the unticked idea not to be generated");
  expect((await app.state()).ledger.some((row) => row.what === "Thumbnail" && row.credits === 1), "a ledger row for the thumbnail");

  // ---- description helpers ----
  await page.locator(".pk-desc").scrollIntoViewIfNeeded();
  await shot("11-description-short");   // a Short: the helper explains why no chapters are offered
  expect(await page.locator('.pk-helper:has-text("Chapters")').innerText().then((t) => /none are offered/.test(t)), "an explanation when chapters cannot be offered");
  await app.run((s, ex, text) => s.updateProject(s.getState().route.projectId, (d) => { d.format = "explainer"; d.targetSec = 480; d.aspect = "16:9"; d.script.text = text; }), LONG_SCRIPT);
  await page.waitForTimeout(200);
  await page.click('button:has-text("Insert chapters")');
  await page.click('button:has-text("Refresh sources"), button:has-text("Insert sources")');
  await page.waitForTimeout(200);
  await page.locator(".pk-desc").scrollIntoViewIfNeeded();
  await shot("12-description-chapters");
  p = await project();
  expect(/Chapters\n0:00 Intro\n0:24 The machine\n1:44 Why it stuck\n3:44 The rival\n\nSources/.test(p.pack.description), "a chapters block starting at 0:00");
  expect(p.pack.description.indexOf("Chapters") < p.pack.description.indexOf("Sources"), "chapters before sources");
  expect((p.pack.description.match(/https:\/\/en\.wikipedia\.org/g) || []).length === 4, "one line per source in use");

  // A link Claude was not given, and an overlay that is too long, are both flagged.
  await type('textarea[aria-label="Description"]', p.pack.description + "\n\nMore: https://example.org/made-up-study");
  await page.waitForSelector("text=not in this video's research");
  await type('input[aria-label="Idea B: overlay text"]', "THIS IS FAR TOO MANY WORDS");
  await page.waitForSelector("text=too many to read at phone size");
  await page.locator(".pk-thumb-foot").scrollIntoViewIfNeeded();
  await shot("12b-flags");
  await type('input[aria-label="Idea B: overlay text"]', "1873");

  // ---- disclosure and checklist ----
  const questions = page.locator(".pk-question");
  await questions.nth(0).locator('button:has-text("No")').click();
  await questions.nth(1).locator('button:has-text("No")').click();
  await questions.nth(2).locator('button:has-text("Yes")').click();
  await page.waitForSelector('text=Answer Yes to the altered content question in YouTube Studio.');
  for (const box of await page.locator(".pk-checks input").all()) await box.check();
  await page.locator(".pk-questions").scrollIntoViewIfNeeded();
  await shot("13-disclosure-checklist");
  p = await project();
  expect(p.pack.disclosure.scene === "yes" && p.pack.disclosure.person === "no", "the disclosure answers to be saved");
  expect(Object.values(p.pack.checks).filter(Boolean).length === 6, "six ticks saved");
  await questions.nth(2).locator('button:has-text("No")').click();
  await page.waitForSelector('text=No disclosure is required for this video.');

  // ---- exports ----
  for (const button of await page.locator('.pk-exports button:has-text("Download")').all()) await button.click();
  await page.waitForTimeout(200);
  const saved = (await calls()).filter((c) => c.cap === "downloads").map((c) => c.filename);
  expect(saved.length === 5 && saved.every((name) => /^[a-z0-9-]+\.(txt|csv|json|md)$/.test(name)), "five exports with safe names, got " + JSON.stringify(saved));
  await page.locator(".pk-exports").scrollIntoViewIfNeeded();
  await shot("14-exports");

  // ---- after it is live ----
  await type('input[aria-label="Views"]', "1,840");
  await type('input[aria-label="Impressions"]', "41000");
  await type('input[aria-label="Click-through rate"]', "2.9%");
  await type('input[aria-label="Still watching at 0:30"]', "64");
  await type('input[aria-label="Average percentage viewed"]', "33");
  await type('input[aria-label="Subscribers gained"]', "12");
  await page.waitForSelector('text=Repackage.');
  await page.locator(".pk-metrics").scrollIntoViewIfNeeded();
  await shot("15-first-reading");
  await page.click('button:has-text("Ask Claude for a post-mortem")');
  await page.waitForSelector("text=Claude's post-mortem");
  await page.locator(".pk-findings").scrollIntoViewIfNeeded();
  await shot("16-post-mortem");
  p = await project();
  expect(p.learn.metrics.views === 1840 && p.learn.metrics.ctr === 2.9, "metrics saved as numbers");
  expect(p.learn.review.includes("Carry into the next video"), "the post-mortem saved");

  // ---- writing again asks first ----
  await page.click('button:has-text("Write it again")');
  await page.waitForSelector('text=Write the package again?');
  await shot("17-rewrite-asks");
  await page.click('.dialog button:has-text("Replace them")');
  await page.waitForTimeout(600);
  p = await project();
  expect(p.pack.title === "Your keyboard is 150 years out of date" && p.pack.thumbs.some((t) => t.asset && t.asset.status === "completed"), "the chosen title and the generated thumbnail to survive a rewrite");
  expect(p.pack.titles.filter((t) => t.alt).length === 2 && p.pack.thumbs.length === 2, "marked alternates to survive and a repeated thumbnail idea to be dropped, got " + p.pack.titles.filter((t) => t.alt).length + " alternates and " + p.pack.thumbs.length + " ideas");
  await page.evaluate(() => document.getElementById("main").scrollTo(0, 0));
  await tall("18-package-final");

  const made = (await calls()).filter((c) => c.cap === "mcp").map((c) => c.tool);
  expect(made.filter((tool) => tool === "generate_image_batch").length === 1, "exactly one generation call, got " + made.join(","));
  expect(made.indexOf("estimate_image_cost") < made.indexOf("generate_image_batch"), "a quote before the generation");
};

/** Failure and switched-off states: Claude declined, Claude missing, Higgsfield not connected. */
async function troubled({ page, shot, tall, app, mock, noClaude, mcpOff }) {
  await app.view("channel");
  if (noClaude) {
    await page.waitForSelector("text=Claude is not available here");
    expect(await page.locator('button:has-text("Answer five questions")').isDisabled(), "drafting to be off without Claude");
    await shot("t1-channel-no-claude");
  } else if (mock.sampleError) {
    await page.click('button:has-text("Answer five questions")');
    await page.fill('textarea[aria-label^="What do you know"]', "Old manuals");
    await page.click('button:has-text("Draft my channel bible")');
    await page.waitForSelector(".note.cut");
    await shot("t1-channel-claude-error");
  }
  await app.example("package");
  await page.waitForTimeout(300);
  if (noClaude) {
    expect(await page.locator('button:has-text("Write it again")').isDisabled(), "writing to be off without Claude");
    await tall("t2-package-no-claude");
  } else if (mock.sampleError) {
    // A declined consent switches Claude off for the visit, so the button is disabled with a
    // reason; any other failure leaves it enabled and shows what went wrong.
    if (await page.locator('button:has-text("Write it again")').isDisabled()) {
      await page.waitForSelector("text=Claude was not allowed for this studio");
      await shot("t2-package-claude-off");
    } else {
      await page.click('button:has-text("Write it again")');
      await page.click('.dialog button:has-text("Replace them")');
      await page.waitForSelector(".note.cut");
      await shot("t2-package-claude-error");
    }
    const s = await app.state();
    expect(s.projects[s.route.projectId].pack.titles.length === 3, "a failed rewrite to leave the package alone");
  }
  if (mock.mcpError || mcpOff) {
    await page.click('.pk-thumb:nth-child(1) .check input');
    if (mcpOff) {
      await page.waitForSelector("text=Connectors are not available in this view");
      expect(await page.locator('button:has-text("Get a quote for 1 thumbnail")').isDisabled(), "quoting to be off without connectors");
    } else {
      await page.click('button:has-text("Get a quote for 1 thumbnail")');
      await page.waitForSelector(".pk-thumbs ~ .note.cut");
    }
    await page.locator(".pk-thumb-foot").scrollIntoViewIfNeeded();
    await shot("t3-thumbnail-higgsfield-trouble");
    const s = await app.state();
    expect(s.projects[s.route.projectId].pack.thumbs[0].asset === null && s.ledger.length === 0, "nothing to be spent or recorded");
  }
}

/** The awkward moments of a thumbnail spend. Each one patches the mock connector for one call. */
async function edges({ page, shot, app, calls }) {
  await page.addStyleTag({ content: ".toasts { display: none; }" });
  await app.example("package");
  const patch = (mode) => page.evaluate(async (how) => {
    const mcp = await window.claude.use("mcp");
    window.__realCall = window.__realCall || mcp.callTool.bind(mcp);
    mcp.callTool = async (server, tool, input, options) => {
      if (how === "unlim" && tool === "generate_image_batch" && input.requests[0].params.use_unlim === undefined) {
        window.__calls.push({ cap: "mcp", server, tool, input, answered: "unlim_choice" });
        return { content: [{ type: "text", text: JSON.stringify({ unlim_choice: { message: "Use unlimited?" } }) }] };
      }
      if (how === "drop" && tool === "generate_image_batch") { window.__calls.push({ cap: "mcp", server, tool, input, answered: "dropped" }); throw { code: "upstream_error", server, message: "socket closed" }; }
      if (how === "poor" && tool === "balance") return { content: [{ type: "text", text: JSON.stringify({ credits: 0.4, subscription_plan_type: "ultra" }) }] };
      return window.__realCall(server, tool, input, options);
    };
  }, mode);
  const quote = async () => {
    await page.click('button:has-text("Get a quote for 1 thumbnail")');
    await page.waitForSelector('button:has-text("Greenlight ·")');
    await page.click('button:has-text("Greenlight ·")');
  };
  const thumb = async () => { const s = await app.state(); return s.projects[s.route.projectId].pack.thumbs[0]; };

  // 1. Higgsfield asks which balance should pay: nothing is submitted until the creator answers.
  await patch("unlim");
  await page.click('.pk-thumb:nth-child(1) .check input');
  await quote();
  await page.waitForSelector("text=Higgsfield asks which balance should pay.");
  await page.locator(".pk-thumb-foot").scrollIntoViewIfNeeded();
  await shot("e1-unlimited-or-credits");
  expect((await thumb()).asset === null, "nothing started while the question is open");
  await page.click('button:has-text("Pay with credits as quoted")');
  await page.waitForSelector("text=Open thumbnail");
  const sent = (await calls()).filter((c) => c.tool === "generate_image_batch");
  expect(sent.length === 2 && sent[1].input.requests[0].params.use_unlim === false, "the answer to be sent as use_unlim false, got " + JSON.stringify(sent.map((c) => c.input.requests[0].params.use_unlim)));
  expect((await thumb()).asset.status === "completed", "the thumbnail to finish after the answer");

  // 2. The connection drops while submitting: no automatic retry, and a warning about paying twice.
  await patch("drop");
  await page.waitForFunction(() => !document.querySelector(".thinking")); // the first batch has fully ended
  await page.waitForTimeout(150);
  await page.click('.pk-thumb:nth-child(1) .check input');
  await quote();
  await page.waitForSelector("text=The connection dropped while submitting");
  await page.locator(".pk-thumb-foot").scrollIntoViewIfNeeded();
  await shot("e2-unknown-outcome");
  expect(await page.locator('.note.cut button:has-text("Try again")').count() === 0, "no retry button after an unknown outcome");
  expect((await calls()).filter((c) => c.tool === "generate_image_batch").length === 3, "exactly one submit attempt, never a silent retry");
  await page.click('.note.cut button[aria-label="Dismiss"]');

  // 3. The balance does not cover the batch: stopped before anything is submitted.
  await patch("poor");
  await quote();
  await page.waitForSelector("text=Not enough credits");
  await page.locator(".pk-thumb-foot").scrollIntoViewIfNeeded();
  await shot("e3-insufficient");
  expect((await calls()).filter((c) => c.tool === "generate_image_batch").length === 3, "nothing submitted when the balance is short");

  // 4. A job left running by an earlier visit can be checked without spending anything.
  await page.evaluate(() => { window.claude.use("mcp").then((mcp) => { mcp.callTool = window.__realCall; }); });
  await app.run((s) => s.updateProject(s.getState().route.projectId, (d) => { d.pack.thumbs[0].asset = { jobId: "00000000-0000-4000-8000-000000000001", status: "pending", credits: 1, at: Date.now() }; }));
  await page.waitForSelector('button:has-text("Check 1 still generating")');
  await page.locator(".pk-thumb-foot").scrollIntoViewIfNeeded();
  await shot("e4-still-generating");
  await page.click('button:has-text("Check 1 still generating")');
  await page.waitForSelector(".pk-thumb-state:has-text('Failed')");
  expect((await thumb()).asset.status === "failed", "the leftover job to be settled by a free status check");
}
