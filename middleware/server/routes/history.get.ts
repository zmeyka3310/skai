import { setResponseHeader } from 'h3';
import { requireSession } from '../lib/auth';
import { debugRoute } from '../lib/debug';
import { getHistory, relay } from '../lib/dsh';

export default debugRoute('GET /history', async (event, debug) => {
  setResponseHeader(event, 'cache-control', 'no-store');
  const { uid } = await requireSession(event);
  debug('session.accepted');
  return relay(event, await getHistory(uid, debug));
});
