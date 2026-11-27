import { defineEventHandler, setResponseHeader } from 'h3';
import { requireSession } from '../lib/auth';
import { getHistory, relay } from '../lib/dsh';

export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'no-store');
  const { uid } = await requireSession(event);
  return relay(event, await getHistory(uid));
});
