import { createHash, randomBytes } from 'node:crypto';
import { createError, getCookie, type H3Event } from 'h3';
import { createStorage } from 'unstorage';
import fsDriver from 'unstorage/drivers/fs-lite';

const sessions = createStorage<{ uid: string }>({
  driver: fsDriver({ base: process.env.MIDDLEWARE_SESSION_DIR || '.data/sessions' }),
});
const digest = (token: string) => createHash('sha256').update(token).digest('hex');

export async function issueSession(): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  let uid: bigint;
  do {
    uid = randomBytes(8).readBigUInt64BE();
  } while (uid === BigInt(0));
  await sessions.setItem(digest(token), { uid: uid.toString() });
  return token;
}

export const sessionCookie = 'token';

/** Отзывает токен: после этого cookie бесполезна, `whoami` выдаст новую сессию. */
export async function dropSession(token: string) {
  await sessions.removeItem(digest(token));
}

export async function getSession(event: H3Event) {
  const token = getCookie(event, sessionCookie);
  if (!token || token.length !== 43 || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  const session = await sessions.getItem(digest(token));
  return session ? { token, uid: session.uid } : null;
}

export async function requireSession(event: H3Event) {
  const session = await getSession(event);
  if (!session) throw createError({ statusCode: 401, statusMessage: 'Invalid or missing session cookie' });
  return session;
}
