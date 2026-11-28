import { randomUUID } from 'node:crypto';
import { defineEventHandler, isError, type H3Event } from 'h3';

type Field = string | number | boolean;
export type Debug = (event: string, fields?: Record<string, Field>) => void;

// Only pass fixed labels, counters, and timings: never log raw input or errors.
export function elapsedMs(started: number): number {
  return Math.round(performance.now() - started);
}

export function debugRoute<T>(
  route: 'GET /whoami' | 'GET /history' | 'POST /sendMessage',
  handler: (event: H3Event, debug: Debug) => Promise<T>,
) {
  return defineEventHandler(async (event) => {
    if (process.env.MIDDLEWARE_DEBUG === 'false') return handler(event, () => {});

    const requestId = randomUUID();
    const debug: Debug = (name, fields) => console.log(JSON.stringify({
      ...fields, time: new Date().toISOString(), level: 'debug', service: 'middleware',
      event: name, route, requestId,
    }));
    const started = performance.now();
    debug('request.start');
    try {
      const result = await handler(event, debug);
      debug('request.finish', { status: event.node.res.statusCode, durationMs: elapsedMs(started) });
      return result;
    } catch (error) {
      debug('request.error', { status: isError(error) ? error.statusCode || 500 : 500, durationMs: elapsedMs(started) });
      throw error;
    }
  });
}
