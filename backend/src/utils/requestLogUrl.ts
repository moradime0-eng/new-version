import { IncomingMessage } from 'http';

export function requestLogUrl(req: IncomingMessage & { originalUrl?: string }): string {
  return (req.originalUrl || req.url || '').replace(
    /([?&](?:t|%74|oauthTicket|state|code|token|access_token|refresh_token)=)[^&]*/gi,
    '$1[redacted]',
  );
}
