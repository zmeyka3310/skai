import { createError, getHeader, setResponseHeader } from 'h3';
import { requireSession } from '../lib/auth';
import { debugRoute } from '../lib/debug';
import { decide, options, question, type Category } from '../lib/decision';
import { archiveChat } from '../lib/conversations';
import { decodeHistory, getHistory, relay, replyText, sendMessage } from '../lib/dsh';
import { buildState, isBareGreeting, isMetaQuestion, readClientMessage } from '../lib/messages';

export default debugRoute('POST /sendMessage', async (event, debug) => {
  setResponseHeader(event, 'cache-control', 'no-store');
  const { uid } = await requireSession(event);
  debug('session.accepted');
  const message = await readClientMessage(event);
  const channel = getHeader(event, 'x-skai-channel') === 'voice' ? 'voice' : 'chat';
  debug('message.decoded');
  const at = new Date().toISOString();
  let reply = '';
  let response;
  try {
    response = await forward(uid, message, debug, channel);
    if (process.env.SKAI_DEMO_CHAT_ARCHIVE === '1') reply = replyText(response);
  } finally {
    await archiveChat(uid, message.text, reply, at, response?.headers.get('x-skai-tools'), channel);
  }
  return relay(event, response);
});

async function forward(uid: string, message: Awaited<ReturnType<typeof readClientMessage>>, debug: Parameters<typeof getHistory>[1], channel: 'chat' | 'voice') {
  const state = buildState(decodeHistory(await getHistory(uid, debug)), message);
  // A bare greeting costs nothing to classify: skip the decision model and let Dsh greet.
  // A question about the dialogue itself ("what did I say before?") is not off-topic: hand it
  // to the agent, which has the history, instead of returning 422.
  let category: Category;
  if (isBareGreeting(message.text) && state.length === 1) {
    category = 'TECH_SUPPORT';
    debug('decision.skipped', { reason: 'initial_greeting' });
  } else {
    const decided = await decide({ state, question, options }, debug);
    category = decided === 'ABUSE' && isMetaQuestion(message.text) ? 'TECH_SUPPORT' : decided;
    if (category !== decided) debug('decision.overridden', { reason: 'meta_question' });
  }
  debug('message.classified', { category });
  if (category === 'ABUSE') {
    throw createError({ statusCode: 422, statusMessage: 'Message is off-topic for internet provider support' });
  }
  return sendMessage({ message, category, uid, channel }, debug);
}
