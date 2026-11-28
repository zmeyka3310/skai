import { sendNoContent, setCookie, setResponseHeader } from 'h3';
import { getSession, issueSession, sessionCookie } from '../lib/auth';
import { debugRoute } from '../lib/debug';

export default debugRoute('GET /whoami', async (event, debug) => {
  setResponseHeader(event, 'cache-control', 'no-store');
  const session = await getSession(event);
  const token = session?.token ?? await issueSession();
  debug(session ? 'session.reused' : 'session.issued');
  setCookie(event, sessionCookie, token, {
    httpOnly: true,
    path: '/',
    sameSite: 'strict',
    secure: process.env.MIDDLEWARE_COOKIE_SECURE !== 'false',
  });
  return sendNoContent(event);
});
