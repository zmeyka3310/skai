import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import { join } from 'node:path';

let lastError = 0;
const allowedTools = new Set(['skai_lookup_address', 'skai_list_tariffs', 'skai_router', 'skai_create_lead',
  'skai_create_incident', 'skai_visit_windows', 'skai_book_visit', 'skai_edit_visit', 'skai_billing_links']);

export async function archiveChat(uid: string, user: string, reply: string, at: string, toolHeader?: string | null, channel: 'chat' | 'voice' = 'chat') {
  const dir = process.env.SKAI_DEMO_CONVERSATIONS_DIR;
  if (process.env.SKAI_DEMO_CHAT_ARCHIVE !== '1' || !dir) return;
  try {
    const id = createHash('sha256').update(`${channel}:${uid}`).digest('hex');
    const max = 16_384;
    const tools = toolHeader?.split(',').filter(name => allowedTools.has(name)).slice(0, 24);
    const row = { at, user: user.slice(0, max), reply: reply.slice(0, max), truncated: user.length > max || reply.length > max,
      ...(tools?.length ? { tools } : {}) };
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const file = await open(join(dir, `${channel}-${id}.jsonl`), constants.O_CREAT | constants.O_APPEND | constants.O_WRONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
    try { if ((await file.stat()).isFile()) await file.writeFile(`${JSON.stringify(row)}\n`); }
    finally { await file.close(); }
  } catch {
    if (Date.now() - lastError > 60_000) {
      lastError = Date.now();
      process.stderr.write('conversation archive write failed\n');
    }
  }
}
