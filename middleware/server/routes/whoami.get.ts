import { getQuery, sendNoContent, setCookie, setResponseHeader } from 'h3';
import { dropSession, getSession, issueSession, sessionCookie } from '../lib/auth';
import { debugRoute } from '../lib/debug';

export default debugRoute('GET /whoami', async (event, debug) => {
  setResponseHeader(event, 'cache-control', 'no-store');
  if (process.env.SKAI_LIVE_CHAT_PHOTOS === '1') setResponseHeader(event, 'X-Skai-Chat-Photos', '1');
  const current = await getSession(event);
  // ?reset=1 — явный новый диалог: старый токен отзывается, выдаётся новый.
  const reset = getQuery(event).reset === '1';
  if (reset && current) {
    await dropSession(current.token);
    debug('session.dropped');
  }
  const session = reset ? null : current;
  const token = session?.token ?? await issueSession();
  debug(reset ? 'session.reset' : session ? 'session.reused' : 'session.issued');
  setCookie(event, sessionCookie, token, {
    httpOnly: true,
    path: '/',
    sameSite: 'strict',
    secure: process.env.MIDDLEWARE_COOKIE_SECURE !== 'false',
  });
  return sendNoContent(event);
});
