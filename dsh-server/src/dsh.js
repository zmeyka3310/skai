/** One long-lived DSH SDK runtime shared by every mode, spoken to over newline JSON-RPC. */
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const DEFAULT_BIN = "/home/zmeyka/.npm/_npx/1e7f6d9597241db0/node_modules/.bin/dsh";

export class DshRuntime {
  constructor({ dshHome, cwd, profile = "skai", bin = process.env.DSH_BIN ?? DEFAULT_BIN, provider, model }) {
    this.profile = profile;
    this.dshHome = dshHome;
    this.cwd = cwd;
    this.bin = bin;
    this.provider = provider ?? process.env.DSH_PROVIDER ?? "deepseek-official";
    this.inferenceBaseUrl = process.env.DSH_INFERENCE_BASE_URL?.trim() || undefined;
    const effectiveBaseUrl = this.inferenceBaseUrl ?? process.env.DEEPSEEK_BASE_URL;
    this.openRouterMessages = this.provider === "deepseek-official" &&
      URL.canParse(effectiveBaseUrl ?? "") && new URL(effectiveBaseUrl).origin === "https://openrouter.ai";
    this.model = model ?? process.env.DSH_MODEL ?? (this.openRouterMessages ? "deepseek/deepseek-v4-flash" : "deepseek-flash");
    this.nextId = 1;
    this.pending = new Map();
    this.waiters = new Map();
    this.turnTexts = new Map();
    this.ready = null;
    this.child = null;
    this.turnTimeoutMs = Number(process.env.SKAI_DSH_TURN_TIMEOUT_MS ?? 45_000);
    if (!Number.isFinite(this.turnTimeoutMs) || this.turnTimeoutMs < 1) this.turnTimeoutMs = 45_000;
  }

  #reset(child, error) {
    if (this.child !== child) return;
    this.child = null;
    this.ready = null;
    for (const waiter of this.waiters.values()) waiter.reject(error);
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
    this.waiters.clear();
    this.turnTexts.clear();
  }

  start() {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      this.child = spawn(this.bin, ["--profile", this.profile], {
        cwd: this.cwd,
        env: {
          ...process.env,
          ...(this.inferenceBaseUrl ? { DEEPSEEK_BASE_URL: this.inferenceBaseUrl } : {}),
          DSH_HOME: this.dshHome,
          DSH_TOOLS_MODE: "native",
          SKAI_OPENROUTER_MESSAGES: this.openRouterMessages ? "1" : "0",
        },
        stdio: ["pipe", "pipe", "pipe"],
      });
      const child = this.child;
      createInterface({ input: child.stdout }).on("line", (line) => { if (this.child === child) this.#onLine(line); });
      // Drain stderr without logging its content during the photo showcase.
      if (process.env.SKAI_LIVE_CHAT_PHOTOS === "1") child.stderr.resume();
      else child.stderr.on("data", (chunk) => process.stderr.write(`[dsh] ${chunk}`));
      child.on("exit", (code) => this.#reset(child, new Error(`dsh exited with ${code}`)));
      child.on("error", (error) => this.#reset(child, error));
      child.stdin.on("error", (error) => this.#reset(child, error));
      this.request("initialize", {
        cwd: this.cwd,
        provider: this.provider,
        model: this.model,
        // DeepSeek sends enabled thinking without the budget OpenRouter expects.
        ...(this.openRouterMessages ? { reasoningEffort: "off", maxTokens: 4096 } : {}),
        approvalRequests: false,
        capabilities: { userQuestions: false },
      }, Math.max(this.turnTimeoutMs, 30_000)).then(resolve, (error) => {
        this.#reset(child, error);
        child.kill("SIGKILL");
        reject(error);
      });
    });
    return this.ready;
  }

  #write(frame) {
    if (!this.child?.stdin.writable) throw new Error("dsh runtime is not running");
    this.child.stdin.write(`${JSON.stringify(frame)}\n`);
  }

  #onLine(line) {
    let frame;
    try {
      frame = JSON.parse(line);
    } catch {
      return;
    }
    if (process.env.DEBUG_DSH) process.stderr.write(`dsh frame: ${frame.method ? 'event' : 'response'}\n`);
    if (frame.id !== undefined && frame.method === undefined) {
      const entry = this.pending.get(frame.id);
      if (!entry) return;
      this.pending.delete(frame.id);
      if (frame.error) entry.reject(new Error(JSON.stringify(frame.error)));
      else entry.resolve(frame.result);
      return;
    }
    if (frame.id !== undefined && frame.method) {
      this.#write({ jsonrpc: "2.0", id: frame.id, error: { code: -32601, message: "unsupported" } });
      return;
    }
    if (frame.method === "session.event") {
      this.#onSessionEvent(frame.params);
      return;
    }
    if (frame.method === "session.query.completed") {
      const key = String(frame.params.sessionId);
      const waiter = this.waiters.get(key);
      if (!waiter) return;
      this.waiters.delete(key);
      waiter.resolve({ finalResponse: frame.params.finalResponse ?? "", finishReason: frame.params.finishReason ?? null });
    }
  }

  #onSessionEvent({ sessionId, event }) {
    const key = String(sessionId);
    if (event?.type === "tool/call") {
      this.waiters.get(key)?.onTool?.(event.data?.name);
      return;
    }
    if (event?.type === "turn/start") {
      this.turnTexts.set(key, []);
      return;
    }
    if (event?.type === "assistant/message") {
      const blocks = event.data?.message?.content ?? [];
      const text = blocks.filter((block) => block.type === "text").map((block) => block.text).join("");
      if (text) {
        const texts = this.turnTexts.get(key) ?? [];
        texts.push(text);
        this.turnTexts.set(key, texts);
      }
      return;
    }
    if (event?.type !== "turn/end") return;
    const waiter = this.waiters.get(key);
    if (!waiter) return;
    this.waiters.delete(key);
    const reason = event.data?.reason ?? {};
    // Only the last non-empty assistant text is the answer; earlier texts are preambles before tool calls.
    const texts = this.turnTexts.get(key) ?? [];
    const answer = [...texts].reverse().find((value) => value.trim()) ?? "";
    waiter.resolve({
      finalResponse: answer,
      finishReason: reason.kind ?? null,
      error: reason.error?.message ?? null,
    });
  }

  request(method, params, timeoutMs = 600000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      try { this.#write({ jsonrpc: "2.0", id, method, params }); }
      catch (error) { this.pending.get(id)?.reject(error); this.pending.delete(id); }
    });
  }

  /** One turn: a trusted mode directive followed by the user's message. */
  async ask(sessionId, text, imageBase64, onTool) {
    await this.start();
    const child = this.child;
    const contentBlocks = [];
    if (imageBase64) {
      const head = Buffer.from(imageBase64, "base64").subarray(0, 12);
      const mimeType = head[0] === 0xff && head[1] === 0xd8 ? "image/jpeg"
        : head[0] === 0x89 && head[1] === 0x50 ? "image/png"
        : head.subarray(0, 4).toString("ascii") === "RIFF" ? "image/webp"
        : "image/gif";
      contentBlocks.push({ type: "image", data: imageBase64, mimeType });
    }
    contentBlocks.push({ type: "text", text });
    const key = String(sessionId);
    let waiter;
    const completed = new Promise((resolve, reject) => { waiter = { resolve, reject, onTool }; this.waiters.set(key, waiter); });
    const timer = setTimeout(() => {
      const error = new Error("dsh turn timed out");
      error.timeout = true;
      this.#reset(child, error);
      child?.kill("SIGKILL");
    }, this.turnTimeoutMs);
    try {
      const [, result] = await Promise.all([this.request("session/query", { sessionId: key, contentBlocks }, this.turnTimeoutMs), completed]);
      return { text: result.finalResponse, finishReason: result.finishReason, error: result.error };
    } finally {
      clearTimeout(timer);
      if (this.waiters.get(key) === waiter) this.waiters.delete(key);
      this.turnTexts.delete(key);
    }
  }

  stop() {
    const child = this.child;
    this.#reset(child, new Error("dsh runtime stopped"));
    try {
      child?.kill("SIGTERM");
    } catch {
      // already gone
    }
  }
}
