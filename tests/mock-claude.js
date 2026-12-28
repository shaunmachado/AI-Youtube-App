// A stand-in for the Claude artifact viewer, for local tests only. It is injected before the
// page's own scripts and gives the app a window.claude with the same shapes the real viewer has:
// sample (Claude), mcp (the Higgsfield connector), db, user, downloads and tts.
// Nothing here talks to a network. Canned Claude replies come from window.__CANNED (canned.js),
// picked by the "Task: <name>" line that every prompt starts with.
(() => {
  const opts = Object.assign({ caps: ["sample", "mcp", "db", "user", "downloads", "tts"], credits: 3004, delay: 60, db: {}, sampleError: null, mcpError: null, search: true }, window.__MOCK || {});
  const log = (window.__calls = []);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const uuid = () => "00000000-0000-4000-8000-" + String(Math.floor(Math.random() * 1e12)).padStart(12, "0");

  // ---- sample ----
  async function sample(input, options = {}) {
    const prompt = typeof input === "string" ? input : input.map((t) => t.content).join("\n");
    const task = (prompt.match(/^Task: ([\w-]+)/m) || [])[1] || "unknown";
    log.push({ cap: "sample", task, options: Object.keys(options) });
    await sleep(opts.delay);
    if (options.signal && options.signal.aborted) throw { code: "cancelled", message: "aborted" };
    if (opts.sampleError) throw { code: opts.sampleError, message: "mock " + opts.sampleError };
    const canned = (window.__CANNED || {})[task];
    const text = canned === undefined ? "[mock] no canned reply for " + task : typeof canned === "string" ? canned : JSON.stringify(canned);
    if (options.onText) {
      const step = Math.max(40, Math.ceil(text.length / 4));
      for (let i = step; i < text.length; i += step) { options.onText({ text: text.slice(0, i), delta: text.slice(i - step, i) }); await sleep(opts.delay / 2); if (options.signal && options.signal.aborted) throw { code: "cancelled", message: "aborted", text: text.slice(0, i) }; }
      options.onText({ text, delta: text });
    }
    return { text, truncated: false, modelTierApplied: options.modelTier || "default", modelApplied: options.model, sources: options.webSearch ? (window.__CANNED_SOURCES || {})[task] || [] : undefined };
  }
  sample.json = async (input, options = {}) => {
    const answer = await sample(input, options);
    try { return JSON.parse(answer.text); } catch { throw { code: "invalid_json", message: "mock reply is not JSON", text: answer.text }; }
  };
  sample.limits = async () => ({ maxPromptBytes: 262144, ...(opts.search ? { webSearch: { maxSearches: 5 } } : {}), modelTiers: ["default", "complex", "quick"] });

  // ---- mcp (Higgsfield) ----
  const PRICE = { z_image: 0.15, seedream_5_0_flash: 0.5, auto: 1, nano_banana_3: 0.75, grok_video_v15_lite: 5, kling3_0_turbo: 7.5, seedance_2_6_flash: 7.5, magi_2: 12.5, seedance_2_6: 35, seed_audio: 5.3, elevenlabs_music_v2_5: 8.72 };
  const jobs = new Map();
  let credits = opts.credits;
  let declined = false; // declineFirst: the viewer says no to the first call, then yes
  const text = (value) => ({ content: [{ type: "text", text: JSON.stringify(value) }], payload: value });
  const priceOf = (params) => { const base = PRICE[params.model] ?? 1; return params.duration && !/audio|music/.test(params.model) ? (base / 5) * params.duration : base; };
  const mcp = {
    async callTool(server, tool, input) {
      log.push({ cap: "mcp", server, tool, input });
      await sleep(opts.delay);
      if (opts.mcpError) throw { code: opts.mcpError, server, message: "mock " + opts.mcpError };
      if (opts.declineFirst && !declined) { declined = true; throw { code: "consent_required", server, message: "" }; }
      if (server !== "Higgsfield") throw { code: "server_not_connected", server, message: "not connected" };
      if (tool === "balance") return text({ credits, subscription_plan_type: "ultra", free_gens: [] });
      if (/^estimate_/.test(tool)) { const c = priceOf(input.params); return text({ cost: { credits: c, credits_exact: c }, quote_ref: "quote:mock" }); }
      if (/^generate_.*_batch$/.test(tool)) {
        const out = input.requests.map((request) => {
          const id = uuid();
          jobs.set(id, { polls: 0, params: request.params, type: tool.includes("video") ? "video" : tool.includes("audio") ? "audio" : "image" });
          credits -= priceOf(request.params);
          return { index: request.index, job_id: id, status: "pending" };
        });
        return text({ jobs: out, submitted_count: out.length, failed_count: 0 });
      }
      if (tool === "jobs_wait") {
        const out = input.jobs.map((entry) => {
          const job = jobs.get(entry.job_id);
          if (!job) return { index: entry.index, job_id: entry.job_id, status: "failed", error: "unknown job" };
          job.polls++;
          const done = job.polls >= (opts.pollsToFinish || 1);
          const ext = job.type === "video" ? "mp4" : job.type === "audio" ? "mp3" : "png";
          return done ? { index: entry.index, job_id: entry.job_id, status: "completed", type: job.type, model: job.params.model, result_url: "https://d8j0ntlcm91z4.cloudfront.net/mock/hf_" + entry.job_id.slice(-6) + "." + ext, file_name: "hf_" + entry.job_id.slice(-6) + "." + ext }
            : { index: entry.index, job_id: entry.job_id, status: "in_progress" };
        });
        const all = out.every((j) => j.status === "completed" || j.status === "failed");
        return text({ jobs: out, all_terminal: all, ...(all ? {} : { poll_after_seconds: 1 }) });
      }
      if (tool === "list_voices") return text({ voices: [{ voice_id: "e2a2d2e6-9ed2-59cd-82af-feaa27f8a678", voice_type: "preset", name: "Grady", gender: "male" }, { voice_id: "11111111-9ed2-59cd-82af-feaa27f8a678", voice_type: "preset", name: "Faye", gender: "female" }], has_more: false });
      throw { code: "not_in_manifest", server, message: "tool not declared" };
    },
  };

  // ---- db ----
  const store = new Map(Object.entries(opts.db));
  const snapDoc = (path) => ({ id: path.split("/").pop(), exists: store.has(path), data: () => (store.has(path) ? Object.freeze(JSON.parse(JSON.stringify(store.get(path)))) : undefined), metadata: { fromCache: false } });
  const db = {
    doc: (path) => ({
      get: async () => { await sleep(10); return snapDoc(path); },
      set: async (data) => { log.push({ cap: "db", op: "set", path }); await sleep(10); store.set(path, JSON.parse(JSON.stringify(data))); },
      update: async (data) => { store.set(path, { ...(store.get(path) || {}), ...data }); },
      delete: async () => { log.push({ cap: "db", op: "delete", path }); store.delete(path); },
    }),
    collection: (path) => ({
      get: async () => { await sleep(opts.dbDelay || 20); const depth = path.split("/").length + 1; return { docs: [...store.keys()].filter((k) => k.startsWith(path + "/") && k.split("/").length === depth).map(snapDoc), metadata: { fromCache: false } }; },
    }),
  };
  window.__db = store;

  const namespaces = {
    sample, mcp, db,
    user: { id: async () => "u_test" },
    downloads: { save: async (file) => { log.push({ cap: "downloads", filename: file.filename, bytes: String(file.data).length }); } },
    tts: { speak: async (lines) => { log.push({ cap: "tts", lines: Array.isArray(lines) ? lines.length : 1 }); await sleep(200); }, stop() {}, onState() {} },
  };
  window.claude = { use: async (name) => (opts.caps.includes(name) ? namespaces[name] : null) };
})();
