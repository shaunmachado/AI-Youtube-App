// The Higgsfield credits section: on the Videos screen, in the Credits view and in the top bar.
//
//   --mock '{"declineFirst":true}'                 the viewer says no to Claude's prompt; Try again then works
//   --mock '{"mcpError":"server_not_connected"}'   no connector: the steps to connect are shown
//   --mock '{"mcpError":"not_in_manifest"}'        Higgsfield was switched off for this page
//   --mock '{"caps":["sample","db","user"]}'       connectors are not available in this view
//   --mock '{"credits":12}'                        a low balance
//   --mock '{"db":{"data/users/u_test/settings":{"kind":"settings","higgsLast":{"credits":2750,"plan":"ultra","at":<ms>}}}}'
//                                                  a returning visit: the last balance shows before any call
const check = (ok, what) => { if (!ok) throw new Error("check failed: " + what); };

export default async ({ page, shot, app, calls }) => {
  const mock = await page.evaluate(() => window.__MOCK || {});
  for (let i = 0; i < 60 && (await app.state()).storage.mode === "loading"; i++) await page.waitForTimeout(250);
  const balanceCalls = async () => (await calls()).filter((c) => c.cap === "mcp" && c.tool === "balance").length;
  const text = (selector) => page.locator(selector).first().innerText();
  const noMcp = Array.isArray(mock.caps) && !mock.caps.includes("mcp");
  const broken = !!mock.mcpError || noMcp;
  const returning = !!(mock.db && mock.db["data/users/u_test/settings"] && mock.db["data/users/u_test/settings"].higgsLast);

  // 1. Arriving never calls Higgsfield: the strip offers the connection instead.
  await page.waitForTimeout(300);
  check((await balanceCalls()) === 0, "no Higgsfield call before a click");
  await shot("01-home-before");
  const strip = await text(".hf-strip");
  check(/Higgsfield credits/i.test(strip), "the Videos screen has a Higgsfield credits strip");
  if (!noMcp && !returning) check(/Connect Higgsfield/.test(strip), "the strip offers Connect Higgsfield");
  if (returning) check(/2,750/.test(strip) && /when last checked/.test(strip), "the strip shows the balance from the last visit");

  // 2. The full section in the Credits view.
  await app.view("ledger");
  check((await balanceCalls()) === 0, "opening Credits does not call Higgsfield");
  await shot("02-credits-before", { full: true });
  const before = await text(".hf");
  if (noMcp) {
    check(/Connectors are not available here/.test(before), "says connectors are not available");
    check((await page.locator(".hf button:has-text('Try again'), .hf button:has-text('Connect Higgsfield')").count()) === 0, "offers no button that cannot work");
    return;
  }
  if (returning) check(/2,750/.test(before) && /Refresh balance/.test(before), "shows the last balance and a refresh button");
  else check(/Connect Higgsfield/.test(before) && /spends nothing/.test(before), "explains the connection and offers the button");

  // 3. Connect.
  await page.click(returning ? ".hf button:has-text('Refresh balance')" : ".hf button:has-text('Connect Higgsfield')");
  await page.waitForFunction(() => !document.querySelector(".hf .thinking"), null, { timeout: 8000 });
  await page.waitForTimeout(150);
  await shot("03-credits-after", { full: true });
  const after = await text(".hf");
  check((await balanceCalls()) === 1, "one balance call for one click");

  if (mock.declineFirst) {
    check(/not allowed for this studio/i.test(after), "a decline is explained");
    await page.click(".hf button:has-text('Try again')");
    await page.waitForFunction(() => /credits remaining/i.test(document.querySelector(".hf")?.innerText || ""), null, { timeout: 8000 });
    await shot("04-credits-after-allow", { full: true });
    check(/3,004/.test(await text(".hf")), "the balance shows after allowing");
  } else if (broken) {
    check(/Higgsfield is not connected|sign in again|did not answer|Too many|was not allowed/i.test(after), "the failure is explained in words");
    if (mock.mcpError === "not_in_manifest") check((await page.locator(".hf button:has-text('Try again')").count()) === 0, "no retry loop after the page was switched off");
    if (mock.mcpError === "server_not_connected" || mock.mcpError === "needs_reauth") check(/Settings, then Connectors/.test(after), "the steps to connect are listed");
    check((await page.locator(".hf-buys").count()) === 0, "no coverage table without a balance");
  } else {
    const credits = mock.credits ?? 3004;
    check(after.includes(credits.toLocaleString("en-US")) && /credits remaining/i.test(after), "the balance is shown");
    check(/Ultra plan/.test(after), "the plan is shown");
    if (credits >= 30) check((await page.locator(".hf-buy").count()) === 6, "six coverage tiles");
    else check(/Running low|No credits left/.test(after), "a low balance is called out");
    check(/credits/.test(await text(".hf-pill")) || (await page.locator(".hf-pill .mono").count()) === 1, "the top bar shows the number");
    const saved = (await app.state()).settings.higgsLast;
    check(saved && saved.credits === credits, "the balance is kept for the next visit");

    // 4. Refresh makes exactly one more call, and the Videos strip shows the same number.
    await page.click(".hf button:has-text('Refresh')");
    await page.waitForFunction(() => !document.querySelector(".hf .thinking"), null, { timeout: 8000 });
    check((await balanceCalls()) === 2, "refresh makes one more call");
    await app.view("home");
    await shot("04-home-after");
    check((await text(".hf-strip")).includes(credits.toLocaleString("en-US")), "the Videos strip shows the balance");
    await page.click(".hf-strip button:has-text('Details')");
    await page.waitForTimeout(200);
    check((await app.state()).route.view === "ledger", "Details opens the Credits view");
  }
};
