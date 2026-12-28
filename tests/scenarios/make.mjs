// Shots and Produce, end to end against the mock viewer.
//
//   node tests/shoot.mjs tests/scenarios/make.mjs --out /tmp/gl/make [--dark]
//
// Other runs, chosen with --mock:
//   '{"mcpError":"server_not_connected"}'   Higgsfield connector not connected
//   '{"caps":["sample","db","user"]}'       no connector capability at all
//   '{"credits":3}'                         balance too low: dialog guard, then the "insufficient" error
//   '{"case":"unlim"}'                      Higgsfield asks: unlimited allowance or credits?
//   '{"case":"unknown"}'                    the connection drops during submit (never retried)
//   '{"case":"partial"}'                    one generation fails
//   '{"case":"stop"}'                       the viewer stops waiting; jobs are collected later
//   '{"case":"fastfirst"}'                  a Hero shot is tried on the fast model, then redone on Hero
//   '{"case":"empty"}'                      a new video: no script, then the first shot list
//   '{"sampleError":"rate_limited"}'        Claude fails while breaking the script into shots
//   '{"caps":["mcp","db","user"]}'          no Claude at all
//
// The money rule is asserted in every run: no generate_* call before the Greenlight button in the
// dialog is pressed, and exactly the ticked items are submitted.

const assert = (ok, message) => { if (!ok) throw new Error("assert: " + message); };

export default async ({ page, shot, app, calls }) => {
  const mock = await page.evaluate(() => window.__MOCK || {});
  const which = mock.case || (mock.mcpError ? "offline" : mock.sampleError ? "claudefail" : mock.caps && !mock.caps.includes("mcp") ? "nocap" : mock.caps && !mock.caps.includes("sample") ? "claudeoff" : mock.credits != null && mock.credits < 10 ? "poor" : "main");
  const generated = async () => (await calls()).filter((c) => c.cap === "mcp" && /^generate_/.test(c.tool));
  const card = (name) => page.locator(".card", { has: page.locator("h2", { hasText: name }) });
  const settle = (ms = 250) => page.waitForTimeout(ms);
  const project = async () => { const s = await app.state(); return s.projects[s.route.projectId]; };
  const dialogGo = page.locator(".dialog-foot .btn.go");
  const toTop = () => page.locator(".main").evaluate((el) => el.scrollTo(0, 0));
  const reveal = async (locator) => { await locator.evaluate((el) => el.scrollIntoView({ block: "start" })); await page.locator(".main").evaluate((el) => el.scrollBy(0, -12)); };
  // The first Higgsfield call of a visit waits for a click, so Claude's permission prompt never appears unasked.
  const connect = async () => { const check = page.locator('button:has-text("Check connection")').first(); if (await check.count()) { await check.click(); await settle(600); } };
  const openProduce = async () => { await app.open("produce"); await toTop(); await settle(400); await connect(); };
  /** Wraps the mock connector so one tool can misbehave. `source` is the body of (tool, input, real) => result | undefined. */
  const patchMcp = (source) => page.evaluate(async (body) => {
    const mcp = await window.claude.use("mcp");
    const real = mcp.callTool.bind(mcp);
    const hook = new (async () => {}).constructor("tool", "input", "real", "state", body);
    const state = (window.__patch = { n: 0 });
    mcp.callTool = async (server, tool, input, options) => {
      const out = await hook(tool, input, real, state);
      if (out === undefined) return real(server, tool, input, options);
      window.__calls.push({ cap: "mcp", server, tool, input, patched: true });
      if (out && out.throw) throw out.throw;
      return { content: [{ type: "text", text: JSON.stringify(out) }], payload: out };
    };
  }, source);

  // ---- Shots without a script, without Claude, and with Claude failing ---------------------
  if (which === "empty") {
    await app.run((s) => { const id = s.createProject({ title: "A new explainer", format: "explainer" }); s.openProject(id, "shots"); });
    await settle();
    await shot("empty-01-no-script");
    assert(await page.locator("text=There is no script yet").count() === 1, "the stage says the script comes first");
    assert(await page.locator('.page-head button:has-text("Break the script into shots")').isDisabled(), "no script, no break");
    await app.run((s, ex) => { s.updateProject(s.getState().route.projectId, (d) => { d.script.text = ex.EXAMPLE_PROJECT.script.text; }); });
    await settle();
    await page.locator('.page-head button:has-text("Break the script into shots")').click();
    await page.waitForFunction(() => document.querySelectorAll(".shot-row").length === 5, null, { timeout: 8000 });
    await shot("empty-02-first-list");
    assert(await page.locator("text=A new shot list is ready to compare").count() === 0, "a first list is applied directly");
    await openProduce();
    await page.waitForSelector("text=Higgsfield is connected");
    await shot("empty-03-produce");
    assert((await generated()).length === 0, "nothing was submitted");
    return;
  }
  if (which === "claudeoff" || which === "claudefail") {
    await app.example("shots");
    const breakButton = page.locator('.page-head button:has-text("Break the script again")');
    if (which === "claudeoff") {
      assert(await breakButton.isDisabled(), "breaking the script needs Claude");
      assert(await page.locator("text=Claude is not available in this view").count() >= 1, "the stage says why");
      await page.locator(".shot").nth(1).locator('.seg.mini button:has-text("Hero")').click();
      await settle();
    } else {
      await breakButton.click();
      await page.waitForSelector(".note.cut");
      assert((await project()).shots.list.length === 7, "a failed answer changes nothing");
    }
    await shot("shots-" + which);
    return;
  }

  // ---- failure states of the connection ----------------------------------------------------
  if (which === "offline" || which === "nocap") {
    await app.example("produce"); await connect();
    await settle(600);
    await shot("produce-" + which);
    await reveal(card("Stills"));
    await shot("produce-" + which + "-stills");
    assert(await page.locator(".note.cut").count() >= 1, "the connection problem is explained");
    assert(await card("Stills").locator(".batchbar .btn.go").isDisabled(), "Greenlight is disabled without a connection");
    assert(await card("Stills").locator('.batchbar .btn:has-text("Get quote")').isDisabled(), "Get quote is disabled without a connection");
    assert(await card("Stills").locator(".mk-row").count() === 6, "the plan stays visible");
    assert((await generated()).length === 0, "nothing was submitted");
    return;
  }

  if (which === "poor") {
    await app.example("produce"); await connect();
    await settle(600);
    await card("Stills").locator(".batchbar .btn.go").click();
    await page.waitForSelector(".dialog-foot");
    await shot("poor-01-dialog-short");
    assert(await dialogGo.isDisabled(), "the dialog refuses a batch the balance cannot cover");
    await page.click('.dialog-foot .btn:has-text("Not yet")');
    // Draft stills fit the balance. The balance then drops before the submit: runBatch must refuse.
    await card("Stills").locator('.seg button:has-text("Draft")').click();
    await settle();
    await card("Stills").locator(".batchbar .btn.go").click();
    await page.waitForSelector(".dialog-foot");
    assert(!(await dialogGo.isDisabled()), "six draft stills fit a balance of three credits");
    await patchMcp('if (tool === "balance") return { credits: 0.2, subscription_plan_type: "ultra" };');
    await dialogGo.click();
    await page.waitForSelector("text=Not enough credits for this batch");
    await reveal(card("Stills"));
    await shot("poor-02-insufficient");
    assert((await generated()).length === 0, "an uncovered batch is never submitted");
    return;
  }

  if (which === "fastfirst") {
    await app.example("produce"); await connect();
    await app.run((s) => { s.updateProject(s.getState().route.projectId, (d) => { d.shots.list[3].treatment = "hero"; d.budget = 200; }); });
    await settle(600);
    await card("Stills").locator(".batchbar .btn.go").click();
    await page.waitForSelector(".dialog-foot");
    await dialogGo.click();
    await card("Stills").locator('button:has-text("Approve all 6 finished")').click({ timeout: 8000 });
    const motion = card("Motion");
    await motion.locator(".mk-head .check input").check();
    await settle();
    await reveal(motion);
    await shot("fast-01-option");
    await motion.locator(".batchbar .btn.go").click();
    await page.waitForSelector(".dialog-foot");
    await shot("fast-02-dialog");
    await dialogGo.click();
    await page.waitForSelector("text=made on the fast model", { timeout: 8000 });
    let sent = await generated();
    const models = sent[1].input.requests.map((r) => r.params.model);
    assert(sent[1].tool === "generate_video_batch" && models.join() === "kling3_0_turbo,seedance_2_6_flash", "the hero shot went to the fast model: " + models.join());
    assert(sent[1].input.requests[1].params.mode === "omni_reference" && sent[1].input.requests[1].params.medias[0].role === "start_image", "it still starts from the approved still");
    await reveal(motion);
    await shot("fast-03-made");
    await motion.locator(".mk-row").nth(1).locator('button:has-text("Redo")').click();
    await page.waitForSelector('.dialog textarea[aria-label="Motion prompt"]');
    await shot("fast-04-redo-choice");
    await page.click('.dialog button:has-text("Get quote")');
    await page.waitForSelector(".dialog-foot");
    await shot("fast-05-hero-dialog");
    await dialogGo.click();
    await page.waitForFunction(() => !document.querySelector(".thinking"), null, { timeout: 8000 });
    sent = await generated();
    assert(sent.length === 3 && sent[2].input.requests.length === 1 && sent[2].input.requests[0].params.model === "seedance_2_6", "the redo used the Hero model");
    return;
  }

  if (which === "unlim" || which === "unknown" || which === "partial" || which === "stop") {
    await app.example("produce"); await connect();
    await settle(600);
    if (which === "unlim") await patchMcp('if (tool === "generate_image_batch" && !("use_unlim" in input.requests[0].params)) return { unlim_choice: { message: "You have unlimited image generations available on this model. Use them for this batch?" } };');
    if (which === "unknown") await patchMcp('if (tool === "generate_image_batch") return { throw: { code: "upstream_error", message: "socket hang up" } };');
    if (which === "partial") await patchMcp('if (tool === "jobs_wait") { const out = await real("Higgsfield", tool, input); const data = JSON.parse(out.content[0].text); data.jobs[0] = { index: data.jobs[0].index, job_id: data.jobs[0].job_id, status: "nsfw", error: "Blocked by the content filter." }; return data; }');
    if (which === "stop") await patchMcp('if (tool === "jobs_wait" && !window.__release) { await new Promise((r) => setTimeout(r, 150)); return { jobs: input.jobs.map((j) => ({ index: j.index, job_id: j.job_id, status: "in_progress" })), all_terminal: false, poll_after_seconds: 1 }; }');
    await card("Stills").locator(".batchbar .btn.go").click();
    await page.waitForSelector(".dialog-foot");
    assert((await generated()).length === 0, "no submit before Greenlight");
    await dialogGo.click();

    if (which === "unlim") {
      await page.waitForSelector("text=Higgsfield asks which balance should pay");
      await reveal(card("Stills"));
      await shot("unlim-01-question");
      assert((await generated()).length === 1, "one submit so far, answered with a question");
      await page.click('button:has-text("Use the unlimited allowance")');
      await page.waitForFunction(() => document.querySelectorAll(".mk-row .btn.go[aria-pressed]").length === 6, null, { timeout: 8000 });
      await shot("unlim-02-done");
      const sent = await generated();
      assert(sent.length === 2, "the answer resubmits once");
      assert(sent[1].input.requests.length === 6 && sent[1].input.requests.every((r) => r.params.use_unlim === true), "every request carries the answer");
    }
    if (which === "unknown") {
      await page.waitForSelector("text=The connection dropped while submitting");
      await settle(1200);
      await reveal(card("Stills"));
      await shot("unknown-01-dropped");
      assert((await generated()).length === 1, "an ambiguous submit is never retried");
      assert(await page.locator('.note.cut button:has-text("Try again")').count() === 0, "no blind retry is offered");
    }
    if (which === "partial") {
      await page.waitForSelector("text=failed in the last batch", { timeout: 8000 });
      await reveal(card("Stills"));
      await shot("partial-01-one-failed");
      assert(await card("Stills").locator('button:has-text("Edit and retry")').count() === 1, "the failed still can be edited and retried");
      assert(await card("Stills").locator('.mk-row input[type="checkbox"]').count() === 1, "only the failed still is offered again");
    }
    if (which === "stop") {
      await page.waitForSelector("text=Generating:", { timeout: 8000 });
      await reveal(card("Stills"));
      await shot("stop-01-generating");
      await card("Stills").locator('.thinking button:has-text("Stop")').click();
      await page.waitForSelector("text=still generating on Higgsfield");
      await toTop();
      await shot("stop-02-stopped");
      assert((await generated()).length === 1, "stopping does not resubmit");
      // Leave and come back: the arrival check collects the finished jobs.
      await page.evaluate(() => { window.__release = true; });
      await app.open("shots");
      await openProduce();
      await page.waitForFunction(() => document.querySelectorAll(".mk-row .btn.go[aria-pressed]").length === 6, null, { timeout: 8000 });
      await shot("stop-03-collected");
      assert((await generated()).length === 1, "collecting later does not resubmit");
    }
    return;
  }

  // ---- main run: Shots ----------------------------------------------------------------------
  await app.example("shots");
  await shot("01-shots");
  assert(await page.locator(".shot-row").count() === 7, "the example has seven shots");

  // Changing a treatment reprices the shot at once.
  const second = page.locator(".shot").nth(1);
  const before = await second.locator(".shot-cost").innerText();
  await second.locator('.seg.mini button:has-text("Motion")').click();
  await settle();
  const after = await second.locator(".shot-cost").innerText();
  assert(before !== after && /8\.5/.test(after), "still to motion reprices 1 to 8.5 (was " + before + ", now " + after + ")");

  // Open a shot, polish its image prompt, use the suggestion.
  await page.locator(".shot").nth(3).locator(".shot-text").click();
  await settle();
  await shot("02-shot-open");
  await page.locator('.shot-edit button:has-text("Polish prompt")').first().click();
  await page.waitForSelector(".mk-suggestion");
  await reveal(page.locator(".shot.open"));
  await shot("03-polish-suggestion");
  await page.click('.mk-suggestion button:has-text("Use this prompt")');
  await settle();
  assert(/Two heavy steel typewriter type bars/.test((await project()).shots.list[3].imagePrompt), "the suggested prompt replaced the old one");
  assert((await calls()).some((c) => c.cap === "sample" && c.task === "prompt-polish"), "prompt polish asked Claude");
  await page.locator(".shot").nth(3).locator(".shot-text").click();

  // Push the plan over budget, then fit it.
  for (const n of [1, 2, 5, 6]) await page.locator(".shot").nth(n).locator('.seg.mini button:has-text("Hero")').click();
  await settle();
  await shot("04-over-budget");
  await page.locator('.page-head button:has-text("Fit to budget")').click();
  await settle();
  await shot("05-fit-to-budget");
  assert(await page.locator("text=Fit to budget changed").count() === 1, "fit to budget says what it changed");
  assert((await project()).shots.list.filter((s) => s.treatment === "hero").length < 4, "hero shots were downgraded");

  // Break the script again: the answer is a proposal until the viewer replaces the list.
  await page.locator('.page-head button:has-text("Break the script again")').click();
  await page.waitForSelector("text=A new shot list is ready to compare");
  await shot("06-proposal");
  assert((await project()).shots.list.length === 7, "the current list is untouched by the answer");
  await page.click('button:has-text("Replace the current list")');
  await settle();
  assert((await project()).shots.list.length === 5, "the canned list of five replaced it");

  // Add, move, delete, export.
  await page.click('.card-head button:has-text("Add a shot")');
  await settle();
  assert((await project()).shots.list.length === 6, "a shot was added by hand");
  await shot("07-shot-added");
  await page.locator('.shot.open button:has-text("Delete this shot")').click();
  await settle();
  await page.locator('button[aria-label="Move shot 2 up"]').click();
  await settle();
  const moved = (await project()).shots.list;
  assert(moved.length === 5 && /workshop/.test(moved[0].visual) && moved[0].n === 1, "shot 2 moved up and the list was renumbered");
  await page.locator('button[aria-label="Move shot 1 down"]').click();
  await page.click('.card-head button:has-text("Download CSV")');
  await settle();
  assert((await calls()).some((c) => c.cap === "downloads" && /shots\.csv$/.test(c.filename)), "the shot list downloads as CSV");
  await shot("08-shots-final");
  assert((await generated()).length === 0, "the Shots stage never submits anything");

  // ---- main run: Produce --------------------------------------------------------------------
  await openProduce();
  await page.waitForSelector("text=Higgsfield is connected");
  await shot("09-produce");
  const stills = card("Stills");
  assert(await stills.locator(".mk-row").count() === 4, "four shots need a still");

  // Untick one, quote, open the dialog: still nothing submitted.
  await stills.locator('.mk-row input[type="checkbox"]').nth(3).uncheck();
  await stills.locator('.batchbar .btn:has-text("Get quote")').click();
  await page.waitForSelector("text=Live quote from Higgsfield");
  await reveal(stills);
  await shot("10-stills-quoted");
  assert((await generated()).length === 0, "a quote submits nothing");
  await stills.locator(".batchbar .btn.go").click();
  await page.waitForSelector(".dialog-foot");
  await shot("11-greenlight-dialog");
  assert((await generated()).length === 0, "opening the dialog submits nothing");
  await dialogGo.click();
  await page.waitForFunction(() => document.querySelectorAll(".mk-row .btn.go[aria-pressed]").length === 3, null, { timeout: 8000 });
  let sent = await generated();
  assert(sent.length === 1 && sent[0].tool === "generate_image_batch", "one image batch was submitted");
  assert(sent[0].input.requests.length === 3, "exactly the three ticked stills were submitted, not the unticked one");
  const wanted = (await project()).shots.list.filter((s) => s.treatment !== "card").slice(0, 3).map((s) => s.imagePrompt);
  assert(sent[0].input.requests.every((r, i) => r.params.prompt.startsWith(wanted[i])), "the submitted prompts are the ticked shots, in order");
  await shot("12-stills-made");

  // Motion waits for approval.
  const motion = card("Motion");
  assert(await motion.locator('.mk-row input[type="checkbox"]').count() === 0, "no clip can be ticked before its still is approved");
  assert(await motion.locator(".batchbar .btn.go").isDisabled(), "Greenlight clips is disabled until a still is approved");
  await stills.locator('button:has-text("Approve all 3 finished")').click();
  await settle();
  await shot("13-stills-approved");
  assert(await motion.locator('.mk-row input[type="checkbox"]').count() === 2, "both clips can be ticked once their stills are approved");

  // Greenlight without a quote on file: the quote is fetched, then the dialog opens.
  await motion.locator(".batchbar .btn.go").click();
  await page.waitForSelector(".dialog-foot");
  assert((await generated()).length === 1, "quoting clips submits nothing");
  await shot("14-motion-dialog");
  await dialogGo.click();
  await page.waitForFunction(() => document.querySelectorAll(".mk-row .btn.go[aria-pressed]").length === 2, null, { timeout: 8000 });
  sent = await generated();
  assert(sent.length === 2 && sent[1].tool === "generate_video_batch" && sent[1].input.requests.length === 2, "one video batch of two clips");
  assert(sent[1].input.requests.every((r) => r.params.medias && r.params.medias[0].role === "start_image"), "each clip starts from its approved still");
  await reveal(card("Motion"));
  await shot("15-motion-made");

  // Voice: own voice by default, generated on request.
  const voice = card("Voice");
  assert(await voice.locator(".mk-read-row").count() >= 3, "the table read shows the script by section");
  await reveal(voice);
  await shot("16-voice-own");
  await voice.locator('button:has-text("Generate narration")').click();
  await voice.locator('button:has-text("Load voices")').click();
  await page.waitForSelector('select[aria-label="Voice"]');
  await voice.locator('select[aria-label="Voice"]').selectOption({ label: "Faye · female" });
  await voice.locator('button:has-text("Split the script into parts")').click();
  await settle();
  await reveal(voice);
  await shot("17-voice-generated");
  await voice.locator(".batchbar .btn.go").click();
  await page.waitForSelector(".dialog-foot");
  await dialogGo.click();
  await page.waitForFunction(() => /parts made/.test(document.body.innerText) && !document.querySelector(".thinking"), null, { timeout: 8000 });
  sent = await generated();
  assert(sent.length === 3 && sent[2].tool === "generate_audio_batch", "one audio batch for the narration");
  assert(sent[2].input.requests.every((r) => r.params.voice_id === "11111111-9ed2-59cd-82af-feaa27f8a678"), "the chosen voice reads every part");

  // Music.
  const music = card("Music");
  await music.locator("textarea").fill("Curious and light instrumental, soft marimba and upright bass, no vocals");
  await music.locator("textarea").blur();
  await settle();
  await music.locator(".batchbar .btn.go").click();
  await page.waitForSelector(".dialog-foot");
  await shot("18-music-dialog");
  await dialogGo.click();
  await page.waitForSelector("text=Make another version");
  sent = await generated();
  assert(sent.length === 4 && sent[3].input.requests.length === 1 && sent[3].input.requests[0].params.duration === 45, "one 45 second music bed");

  // Redo one still: prompt edit, then the same quote and Greenlight gate (this one goes over budget).
  await stills.locator('button:has-text("Redo")').first().click();
  await page.waitForSelector('.dialog textarea[aria-label="Image prompt"]');
  await shot("19-redo-dialog");
  await page.click('.dialog button:has-text("Get quote")');
  await page.waitForSelector(".dialog-foot");
  assert((await generated()).length === 4, "a redo is not submitted before Greenlight either");
  await shot("20-redo-over-budget");
  if (await dialogGo.isDisabled()) await page.locator(".dialog .check input").check();
  await dialogGo.click();
  await page.waitForFunction(() => !document.querySelector(".thinking") && document.querySelectorAll(".card .mk-row .btn.go[aria-pressed]").length >= 1, null, { timeout: 8000 });
  assert((await generated()).length === 5, "the redo was one more batch");

  // Review and hand-off.
  const review = card("Review and hand-off");
  assert(await review.locator("tbody tr").count() === 7, "three stills, two clips, one narration part and the music bed are listed");
  await review.locator('button:has-text("Download edit list")').click();
  await settle();
  assert((await calls()).some((c) => c.cap === "downloads" && /edit-list\.csv$/.test(c.filename)), "the edit list downloads as CSV");
  await settle(4600); // let the toasts clear
  await toTop();
  await shot("21-produce-final");
  await reveal(card("Music"));
  await shot("22-music-and-review");
  await page.locator(".main").evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await settle();
  await shot("23-review");
  const ledger = (await app.state()).ledger;
  assert(ledger.length === 5 && ledger.every((row) => row.charged != null), "every batch is in the ledger with its real charge");
};
