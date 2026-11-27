import { createError, defineEventHandler, setResponseHeader } from 'h3';
import { requireSession } from '../lib/auth';
import { decide, options, question, type Category } from '../lib/decision';
import { decodeHistory, getHistory, relay, sendMessage } from '../lib/dsh';
import { buildState, isBareGreeting, isMetaQuestion, readClientMessage } from '../lib/messages';

export default defineEventHandler(async (event) => {
  setResponseHeader(event, 'cache-control', 'no-store');
  const { uid } = await requireSession(event);
  const message = await readClientMessage(event);
  const state = buildState(decodeHistory(await getHistory(uid)), message);
  // A bare greeting costs nothing to classify: skip the decision model and let Dsh greet.
  // A question about the dialogue itself ("what did I say before?") is not off-topic: hand it
  // to the agent, which has the history, instead of returning 422.
  let category: Category;
  if (isBareGreeting(message.text) && state.length === 1) {
    category = 'TECH_SUPPORT';
  } else {
    const decided = await decide({ state, question, options });
    category = decided === 'ABUSE' && isMetaQuestion(message.text) ? 'TECH_SUPPORT' : decided;
  }
  if (category === 'ABUSE') {
    throw createError({ statusCode: 422, statusMessage: 'Message is off-topic for internet provider support' });
  }
  return relay(event, await sendMessage({ message, category, uid }));
});
