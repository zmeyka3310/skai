/** A long-lived DSH SDK runtime (one per mode profile) spoken to over newline JSON-RPC. */
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const DEFAULT_BIN = "/home/zmeyka/.npm/_npx/1e7f6d9597241db0/node_modules/.bin/dsh";

export class DshRuntime {
  constructor({ profile, dshHome, cwd, bin = process.env.DSH_BIN ?? DEFAULT_BIN, provider, model }) {
    this.profile = profile;
    this.dshHome = dshHome;
    this.cwd = cwd;
    this.bin = bin;
    this.provider = provider ?? process.env.DSH_PROVIDER ?? "deepseek-official";
    this.model = model ?? process.env.DSH_MODEL ?? "deepseek-flash";
    this.nextId = 1;
    this.pending = new Map();
    this.waiters = new Map();
    this.turnText = new Map();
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
          DSH_HOME: this.dshHome,
          DSH_TOOLS_MODE: "native",
          DEEPSEEK_HARNESS_SDK: "1",
        },
        stdio: ["pipe", "pipe", "pipe"],
      });
      const lines = createInterface({ input: this.child.stdout });
      lines.on("line", (line) => this.#onLine(line));
      this.child.stderr.on("data", (chunk) => process.stderr.write(`[dsh:${this.profile}] ${chunk}`));
      this.child.on("exit", (code) => {
        const error = new Error(`dsh ${this.profile} exited with ${code}`);
        for (const { reject: fail } of this.pending.values()) fail(error);
        this.pending.clear();
        this.ready = null;
      });
      this.request("initialize", {
        cwd: this.cwd,
        provider: this.provider,
        model: this.model,
        approvalRequests: false,
        capabilities: { userQuestions: false },
      }).then(resolve, reject);
    });
    return this.ready;
  }

  #write(frame) {
    if (!this.child?.stdin.writable) throw new Error("dsh runtime is not running");
    if (process.env.DEBUG_DSH) process.stderr.write(`-> ${JSON.stringify(frame).slice(0, 400)}\n`);
    this.child.stdin.write(`${JSON.stringify(frame)}\n`);
  }

  #onLine(line) {
    if (process.env.DEBUG_DSH) process.stderr.write(`<- ${line.slice(0, 400)}\n`);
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
      // server-to-client requests we do not use: refuse instead of hanging the runtime
      this.#write({ jsonrpc: "2.0", id: frame.id, error: { code: -32601, message: "unsupported" } });
      return;
    }
    if (frame.method === "session.event") {
      this.#onSessionEvent(frame.params);
      return;
    }
    if (frame.method === "session.query.completed") {
      const key = `${frame.params.sessionId}`;
      const waiter = this.waiters.get(key);
      if (!waiter) return;
      this.waiters.delete(key);
      waiter.resolve({ finalResponse: frame.params.finalResponse ?? "", finishReason: frame.params.finishReason ?? null });
    }
  }

  #onSessionEvent({ sessionId, event }) {
    const key = String(sessionId);
    if (event?.type === "turn/start") {
      this.turnText.set(key, "");
      return;
    }
    if (event?.type === "assistant/message") {
      const blocks = event.data?.message?.content ?? [];
      const text = blocks.filter((block) => block.type === "text").map((block) => block.text).join("");
      if (text) this.turnText.set(key, (this.turnText.get(key) ?? "") + text);
      return;
    }
    if (event?.type !== "turn/end") return;
    const waiter = this.waiters.get(key);
    if (!waiter) return;
    this.waiters.delete(key);
    const reason = event.data?.reason ?? {};
    waiter.resolve({
      finalResponse: this.turnText.get(key) ?? "",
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

  async ask(sessionId, text, imageBase64) {
    await this.start();
    const contentBlocks = [];
    if (imageBase64) contentBlocks.push({ type: "image", data: imageBase64, mimeType: "image/jpeg" });
    contentBlocks.push({ type: "text", text });
    const completed = new Promise((resolve, reject) => {
      this.waiters.set(sessionId, { resolve, reject });
      setTimeout(() => {
        if (this.waiters.delete(sessionId)) reject(new Error("turn timed out"));
      }, 180000);
    });
    await this.request("session/query", { sessionId, contentBlocks });
    const result = await completed;
    return { text: result.finalResponse ?? "", finishReason: result.finishReason ?? null };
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
