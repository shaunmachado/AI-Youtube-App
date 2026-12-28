// Runs the writing stages on answers a real Claude gave to this app's own prompts (with live web
// search), to see how the screens hold up under real lengths, and checks that an answer cut off
// part-way keeps the items that did arrive.
//
//   REAL_DIR=/path/to/answers node tests/shoot.mjs tests/scenarios/real.mjs --out /tmp/gl/real [--dark]
//
// REAL_DIR holds idea.json, research.json, shots.json and draft-answer.txt. They are not kept in
// the repository; the scenario is skipped when the folder is missing.
import fs from "node:fs";
import path from "node:path";

export default async ({ page, shot, app }) => {
  const dir = process.env.REAL_DIR || "/tmp/gl/real";
  const read = (name) => fs.readFileSync(path.join(dir, name), "utf8");
  if (!fs.existsSync(path.join(dir, "research.json"))) { console.log("real answers not found, skipped"); return; }
  const answers = { "idea-angles": read("idea.json"), "research-brief": read("research.json"), "shot-list": read("shots.json"), "script-draft": read("draft-answer.txt") };
  const research = JSON.parse(answers["research-brief"]);
  const check = (ok, message) => { if (!ok) throw new Error("check failed: " + message); };
  const button = (name) => page.getByRole("button", { name, exact: true }).first();
  const idle = async () => { await page.waitForFunction(() => !document.querySelector(".thinking"), null, { timeout: 20000 }); await page.waitForTimeout(250); };
  const project = async () => { const state = await app.state(); return state.projects[state.route.projectId]; };
  const feed = (task, text, sources) => page.evaluate(([t, value, pages]) => { window.__CANNED[t] = value; if (pages) window.__CANNED_SOURCES[t] = pages; }, [task, text, sources || null]);

  for (let tries = 0; tries < 60 && (await app.state()).storage.mode === "loading"; tries++) await page.waitForTimeout(250);
  const pages = [...new Set(research.claims.map((claim) => claim.url))].slice(0, 3).map((url) => ({ url, title: url }));
  await feed("idea-angles", answers["idea-angles"]);
  await feed("research-brief", answers["research-brief"], pages);
  await feed("shot-list", answers["shot-list"]);
  await feed("script-draft", answers["script-draft"]);

  await page.fill('input[placeholder^="e.g. why every keyboard"]', "why the best-before date exists");
  await button("Start explainer").click();
  await button("Pitch angles").click();
  await idle();
  check((await project()).idea.angles.length === 6, "six real angles are kept");
  await shot("01-idea-real", { full: true });
  await page.getByRole("button", { name: "Use this angle" }).first().click();
  await page.waitForTimeout(300);
  await shot("02-idea-chosen");

  await app.open("research");
  await button("Run research").click();
  await idle();
  let claims = (await project()).research.claims;
  check(claims.length === research.claims.length, "every real claim is kept, got " + claims.length);
  check(claims.filter((claim) => claim.inResults).length > 0 && claims.some((claim) => !claim.inResults), "claims are marked by whether Claude read their page");
  await shot("03-research-real", { full: true });

  // The same answer cut off at 55 percent: the complete claims are kept and the viewer is told.
  await feed("research-brief", answers["research-brief"].slice(0, Math.floor(answers["research-brief"].length * 0.55)), pages);
  await button("Research again").click();
  await page.waitForTimeout(300);
  const replace = page.locator(".dialog button", { hasText: /replace/i }).first();
  if (await replace.count()) await replace.click();
  await idle();
  claims = (await project()).research.claims;
  check(claims.length >= 5 && claims.length < research.claims.length, "a cut-off answer keeps its complete claims, got " + claims.length);
  await shot("04-research-cut-off");

  await app.open("script");
  await button("Write draft").click();
  await idle();
  check(/## Why it stuck/.test((await project()).script.text), "the real draft is in the editor");
  await shot("05-script-real", { full: true });

  await app.open("shots");
  await button("Break the script into shots").click();
  await idle();
  const shots = (await project()).shots.list;
  check(shots.length === 14 && shots.every((s, i) => s.n === i + 1), "fourteen real shots, numbered in order");
  check(shots.filter((s) => s.treatment === "card").length === 3 && shots.filter((s) => s.treatment === "hero").length === 1, "treatments survive: three cards and one hero");
  await shot("06-shots-real", { full: true });
};
