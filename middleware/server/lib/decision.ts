import { createError } from 'h3';
import { ofetch } from 'ofetch';
import { elapsedMs, type Debug } from './debug';

export const options = {
  ABUSE:
    'Off-topic message guaranteed not related to internet provider support; a greeting, a question about this chat or a request to repeat something is not off-topic',
  END: 'Only if the user is obviously done talking; never for a greeting or a question',
  TECH_SUPPORT: 'Internet provider tech-support',
  BILLING: 'Billing specific for an existing customer',
  SALES: 'Looking to connect or exploring prices/services',
  HUMAN: 'User wants to talk to a human',
} as const;

export type Category = keyof typeof options;
export const question = 'Classify the last message in an internet provider support chat';

export async function decide(input: {
  state: string[];
  question: string;
  options: typeof options;
}, debug: Debug): Promise<Category> {
  const model = process.env.OPENROUTER_DECISION_MODEL || 'perplexity/pplx-decider-flash-v1.3:free';
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    debug('decision.error', { reason: 'missing_api_key' });
    throw createError({ statusCode: 503, statusMessage: 'Decision model is not configured' });
  }

  // CPU decider under load can exceed 15 s; the client already waits for the agent.
  const timeoutMs = 30_000;
  const signal = AbortSignal.timeout(timeoutMs);
  const started = performance.now();
  debug('decision.start', { contextMessages: input.state.length, timeoutMs });
  let failure = 'upstream_request';
  let upstreamStatus = 0;
  try {
    const response = await ofetch.raw<{ answers?: { category?: { type?: unknown; choice?: unknown } } }>(
      process.env.OPENROUTER_DECISIONS_URL || 'https://openrouter.ai/api/alpha/decisions',
      {
        method: 'POST',
        retry: false,
        redirect: 'error',
        onResponse: ({ response }) => { upstreamStatus = response.status; },
        signal,
        headers: { authorization: `Bearer ${apiKey}` },
        body: {
          model,
          state: JSON.stringify(input.state),
          questions: {
            category: { type: 'choice', instructions: input.question, criteria: input.options },
          },
        },
      },
    );
    const answer = response._data?.answers?.category;
    const choice = answer?.choice;
    if (answer?.type !== 'choice' || typeof choice !== 'string' || !Object.hasOwn(input.options, choice)) {
      failure = 'invalid_answer';
      throw new Error('Invalid decision');
    }
    debug('decision.finish', { category: choice, status: response.status, durationMs: elapsedMs(started) });
    return choice as Category;
  } catch {
    debug('decision.error', {
      reason: signal.aborted ? 'timeout' : failure,
      ...(upstreamStatus ? { status: upstreamStatus } : {}),
      durationMs: elapsedMs(started),
    });
    throw createError({
      statusCode: signal.aborted ? 504 : 502,
      statusMessage: signal.aborted ? 'Decision model timed out' : 'Decision model failed',
    });
  }
}
