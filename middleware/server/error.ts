import { sendNoContent, setResponseHeader, type H3Error, type H3Event } from 'h3';

export default function handleError(error: H3Error, event: H3Event) {
  setResponseHeader(event, 'cache-control', 'no-store');
  return sendNoContent(event, error.statusCode || 500);
}
