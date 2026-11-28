import { createError, getHeader, setResponseHeader } from 'h3';
import { randomUUID } from 'node:crypto';
import { requireSession } from '../lib/auth';
import { debugRoute } from '../lib/debug';
import { decide, options, question, type Category } from '../lib/decision';
import { archiveChat } from '../lib/conversations';
import { decodeHistory, getHistory, relay, replyText, sendMessage } from '../lib/dsh';
import { buildState, isBareGreeting, isMetaQuestion, readClientMessage } from '../lib/messages';

// Advance before classification, including rejected/failed submissions. Eviction or a
// middleware restart safely breaks continuity instead of confirming an older proposal.
const lastTurns = new Map<string, string>();
export default debugRoute('POST /sendMessage', async (event, debug) => {
  setResponseHeader(event, 'cache-control', 'no-store');
  const { uid } = await requireSession(event);
  debug('session.accepted');
  const message = await readClientMessage(event);
  const turn = { previous: lastTurns.get(uid), current: randomUUID() };
  lastTurns.delete(uid);
  if (lastTurns.size >= 10000) lastTurns.delete(lastTurns.keys().next().value!);
  lastTurns.set(uid, turn.current);
  if (Object.hasOwn(message, 'media') && process.env.SKAI_LIVE_CHAT_PHOTOS !== '1') {
    throw createError({ statusCode: 409, statusMessage: 'Photo uploads are disabled' });
  }
  const channel = getHeader(event, 'x-skai-channel') === 'voice' ? 'voice' : 'chat';
  debug('message.decoded');
  const at = new Date().toISOString();
  let archive = false;
  let reply = '';
  let response;
  try {
    const history = decodeHistory(await getHistory(uid, debug));
    archive = !message.media?.length && !history.some((entry) => entry.media?.length);
    response = await forward(uid, message, history, debug, channel, turn);
    if (archive && process.env.SKAI_DEMO_CHAT_ARCHIVE === '1') reply = replyText(response);
  } finally {
    if (archive && response?.headers.get('x-skai-private-turn') !== '1') {
      await archiveChat(uid, message.text, reply, at, response?.headers.get('x-skai-tools'), channel);
    }
  }
  return relay(event, response);
});

async function forward(uid: string, message: Awaited<ReturnType<typeof readClientMessage>>, history: ReturnType<typeof decodeHistory>, debug: Parameters<typeof getHistory>[1], channel: 'chat' | 'voice', turn: { current: string; previous?: string }) {
  const state = buildState(history, message);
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
  if (message.media?.length && (category === 'HUMAN' || category === 'END')) {
    throw createError({ statusCode: 409, statusMessage: 'Send this request without a photo' });
  }
  return sendMessage({ message, category, uid, channel, turn }, debug);
}
