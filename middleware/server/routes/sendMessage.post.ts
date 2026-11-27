import { createError, defineEventHandler, setResponseHeader } from 'h3';
import { requireSession } from '../lib/auth';
import { decide, options, question } from '../lib/decision';
import { decodeHistory, getHistory, relay, sendMessage } from '../lib/dsh';
import { buildState, readClientMessage } from '../lib/messages';

export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'no-store');
  const { uid } = await requireSession(event);
  const message = await readClientMessage(event);
  const state = buildState(decodeHistory(await getHistory(uid)), message);
  const category = await decide({ state, question, options });
  if (category === 'ABUSE') {
    throw createError({ statusCode: 422, statusMessage: 'Message is off-topic for internet provider support' });
  }
  return relay(event, await sendMessage({ message, category, uid }));
});
