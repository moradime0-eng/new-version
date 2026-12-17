import { IncomingMessage } from 'http';

export function requestLogUrl(req: IncomingMessage & { originalUrl?: string }): string {
  return (req.originalUrl || req.url || '').replace(/([?&](?:t|%74)=)[^&]*/g, '$1[redacted]');
}
