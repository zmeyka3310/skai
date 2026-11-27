import { defineEventHandler, sendNoContent, setCookie, setResponseHeader } from 'h3';
import { getSession, issueSession, sessionCookie } from '../lib/auth';

export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'no-store');
  const token = (await getSession(event))?.token ?? await issueSession();
  setCookie(event, sessionCookie, token, {
    httpOnly: true,
    path: '/',
    sameSite: 'strict',
    secure: process.env.MIDDLEWARE_COOKIE_SECURE !== 'false',
  });
  return sendNoContent(event);
});
