import { createError } from 'h3';
import { ofetch } from 'ofetch';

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
}): Promise<Category> {
  const model = process.env.OPENROUTER_DECISION_MODEL || 'perplexity/pplx-decider-flash-v1.3:free';
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw createError({ statusCode: 503, statusMessage: 'Decision model is not configured' });
  }

  // CPU decider under load can exceed 15 s; the client already waits for the agent.
  const signal = AbortSignal.timeout(30_000);
  try {
    const result = await ofetch<{ answers?: { category?: { type?: unknown; choice?: unknown } } }>(
      process.env.OPENROUTER_DECISIONS_URL || 'https://openrouter.ai/api/alpha/decisions',
      {
        method: 'POST',
        retry: false,
        redirect: 'error',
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
    const answer = result?.answers?.category;
    const choice = answer?.choice;
    if (answer?.type !== 'choice' || typeof choice !== 'string' || !Object.hasOwn(input.options, choice)) {
      throw new Error('Invalid decision');
    }
    return choice as Category;
  } catch {
    throw createError({
      statusCode: signal.aborted ? 504 : 502,
      statusMessage: signal.aborted ? 'Decision model timed out' : 'Decision model failed',
    });
  }
}
