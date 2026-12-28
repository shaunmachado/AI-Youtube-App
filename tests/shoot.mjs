// Local test runner: serves app/ on a loopback port, opens it in headless Chrome with the mock
// viewer (mock-claude.js + canned.js) injected, runs a scenario and saves screenshots.
//
//   node tests/shoot.mjs tests/scenarios/<name>.mjs [--out DIR] [--dark] [--mock '{"caps":["sample"]}']
//
// A scenario is a module whose default export is async ({ page, shot, app, calls }) => {}.
//   shot(name)            save <out>/<name>.png
//   app.example(stage)    load the example video and open a stage
//   app.open(stage)       open a stage of the current video;  app.view(name) for home/channel/ledger
//   app.state()           a JSON copy of the store
//   calls()               everything the page asked the mock viewer to do
// Needs playwright-core and a Chrome binary: set PLAYWRIGHT_CORE and CHROME, or use the defaults.

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, "../app");
const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf("--" + name); return i < 0 ? fallback : args[i + 1] ?? true; };
const scenarioPath = args.find((a) => a.endsWith(".mjs"));
const out = path.resolve(flag("out", "/tmp/greenlight-shots"));
const dark = args.includes("--dark");
const mock = flag("mock", "{}");
fs.mkdirSync(out, { recursive: true });

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".json": "application/json", ".png": "image/png" };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const file = path.join(appDir, path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, ""), url.pathname.endsWith("/") ? "index.html" : "");
  if (!file.startsWith(appDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404).end("not found"); return; }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = "http://127.0.0.1:" + server.address().port;

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "/opt/node-tools/node_modules/playwright-core");
const browser = await chromium.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const context = await browser.newContext({ viewport: { width: Number(flag("width", 1360)), height: Number(flag("height", 880)) }, colorScheme: dark ? "dark" : "light" });
const page = await context.newPage();
const errors = [];
page.on("console", (m) => { if (m.type() === "error" && !/favicon/.test(m.location().url || "")) errors.push(m.text() + " [" + (m.location().url || "") + "]"); });
page.on("pageerror", (e) => errors.push("uncaught: " + (e.stack || e)));
if (!args.includes("--bare")) {
  await page.addInitScript("window.__MOCK = " + mock + ";");
  await page.addInitScript({ path: path.join(here, "canned.js") });
  await page.addInitScript({ path: path.join(here, "mock-claude.js") });
}
await page.goto(origin + "/index.html");
await page.waitForSelector(".frame", { timeout: 10000 }).catch(() => {});
await page.waitForTimeout(400);

const store = (fn, arg) => page.evaluate(async ([source, value]) => { const s = await import("/js/lib/store.js"); const ex = await import("/js/lib/example.js"); return new Function("s", "ex", "arg", "return (" + source + ")(s, ex, arg)")(s, ex, value); }, [fn.toString(), arg]);
const app = {
  example: async (stage = "idea") => { await store((s, ex, st) => { const id = s.insertProject(ex.EXAMPLE_PROJECT); s.openProject(id, st); return id; }, stage); await page.waitForTimeout(250); },
  open: async (stage) => { await store((s, ex, st) => s.openProject(s.getState().route.projectId, st), stage); await page.waitForTimeout(250); },
  view: async (view) => { await store((s, ex, v) => s.go({ view: v }), view); await page.waitForTimeout(250); },
  state: () => store((s) => JSON.parse(JSON.stringify(s.getState()))),
  run: store,
};
// The page scrolls inside #main, so a whole-screen picture needs a window as tall as the content.
const shot = async (name, options = {}) => {
  const file = path.join(out, name + ".png");
  const size = page.viewportSize();
  if (options.full) {
    const height = await page.evaluate(() => { const main = document.getElementById("main"); return main ? main.scrollHeight + 60 : 0; });
    await page.setViewportSize({ width: size.width, height: Math.min(Math.max(height, size.height), 7000) });
    await page.waitForTimeout(120);
  }
  await page.screenshot({ path: file });
  if (options.full) { await page.setViewportSize(size); await page.waitForTimeout(80); }
  console.log("shot " + file);
};
const calls = () => page.evaluate(() => window.__calls || []);

let failed = false;
try {
  if (scenarioPath) await (await import(pathToFileURL(path.resolve(scenarioPath)).href)).default({ page, shot, app, calls, origin });
  else await shot("home");
} catch (error) { failed = true; console.error("scenario failed: " + (error.stack || error)); await shot("failure").catch(() => {}); }
console.log(JSON.stringify({ errors: errors.slice(0, 20) }));
await browser.close();
server.close();
process.exit(failed || errors.length ? 1 : 0);
