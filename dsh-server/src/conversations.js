import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";

const maxText = 16_384;
export function conversationWriter(dir, onError = () => {}) {
  // Append a whole turn in one operation and serialize writes per thread.
  const pending = new Map();
  return async ({ channel, uid, input, reply, tools }) => {
    if (!dir || typeof reply !== "string") return;
    const id = createHash("sha256").update(`${channel}:${uid}`).digest("hex");
    const user = typeof input === "string" ? input : "";
    const row = { at: new Date().toISOString(), user: user.slice(0, maxText), reply: reply.slice(0, maxText),
      truncated: user.length > maxText || reply.length > maxText, ...(tools?.length ? { tools } : {}) };
    const path = join(dir, `${channel}-${id}.jsonl`);
    const write = (pending.get(id) ?? Promise.resolve()).catch(() => {}).then(async () => {
      const file = await open(path, constants.O_CREAT | constants.O_APPEND | constants.O_WRONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
      try {
        if (!(await file.stat()).isFile()) return;
        await file.appendFile(`${JSON.stringify(row)}\n`);
      } finally { await file.close(); }
    });
    pending.set(id, write);
    try { await write; } catch { onError(); }
    finally { if (pending.get(id) === write) pending.delete(id); }
  };
}
