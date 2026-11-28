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
      createInterface({ input: this.child.stdout }).on("line", (line) => this.#onLine(line));
      this.child.stderr.on("data", (chunk) => process.stderr.write(`[dsh] ${chunk}`));
      this.child.on("exit", (code) => {
        const error = new Error(`dsh exited with ${code}`);
        for (const { reject: fail } of this.pending.values()) fail(error);
        this.pending.clear();
        this.ready = null;
      });
      this.request("initialize", {
        cwd: this.cwd,
        provider: this.provider,
        model: this.model,
        // DeepSeek sends enabled thinking without the budget OpenRouter expects.
        ...(this.openRouterMessages ? { reasoningEffort: "off", maxTokens: 4096 } : {}),
        approvalRequests: false,
        capabilities: { userQuestions: false },
      }).then(resolve, reject);
    });
    return this.ready;
  }

  #write(frame) {
    if (!this.child?.stdin.writable) throw new Error("dsh runtime is not running");
    this.child.stdin.write(`${JSON.stringify(frame)}\n`);
  }

  #onLine(line) {
    if (process.env.DEBUG_DSH) process.stderr.write(`<- ${line.slice(0, 300)}\n`);
    let frame;
    try {
      frame = JSON.parse(line);
    } catch {
      return;
    }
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
      this.#write({ jsonrpc: "2.0", id, method, params });
    });
  }

  /** One turn: a trusted mode directive followed by the user's message. */
  async ask(sessionId, text, mode, imageBase64, category) {
    await this.start();
    const contentBlocks = [{ type: "text", text: `[SKAI_MODE ${mode}]` }];
    if (category) contentBlocks.push({ type: "text", text: `[SKAI_CATEGORY ${category}]` });
    if (imageBase64) contentBlocks.push({ type: "image", data: imageBase64, mimeType: "image/jpeg" });
    contentBlocks.push({ type: "text", text });
    const completed = new Promise((resolve) => this.waiters.set(String(sessionId), { resolve }));
    await this.request("session/query", { sessionId: String(sessionId), contentBlocks });
    const result = await completed;
    return { text: result.finalResponse, finishReason: result.finishReason, error: result.error };
  }

  stop() {
    try {
      this.child?.kill("SIGTERM");
    } catch {
      // already gone
    }
    this.ready = null;
  }
}
