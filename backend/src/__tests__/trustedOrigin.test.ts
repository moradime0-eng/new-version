import { Request, Response, NextFunction } from 'express';
import { requireTrustedOrigin } from '../middlewares/requireTrustedOrigin';

describe('cookie-authenticated mutation origin guard', () => {
  const previous = {
    client: process.env.CLIENT_URL,
    frontend: process.env.FRONTEND_URL,
  };
  afterAll(() => {
    if (previous.client === undefined) delete process.env.CLIENT_URL;
    else process.env.CLIENT_URL = previous.client;
    if (previous.frontend === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = previous.frontend;
  });

  const run = (headers: Record<string, string>) => {
    const req = { get: (name: string) => headers[name.toLowerCase()] } as unknown as Request;
    const next = jest.fn() as unknown as NextFunction;
    requireTrustedOrigin(req, {} as Response, next);
    return next as jest.Mock;
  };

  it('accepts configured same-origin requests and requests without browser metadata', () => {
    process.env.CLIENT_URL = 'https://app.example.test/path';
    const sameOrigin = run({ origin: 'https://app.example.test' });
    expect(sameOrigin).toHaveBeenCalledWith();
    const serverClient = run({});
    expect(serverClient).toHaveBeenCalledWith();
  });

  it('rejects untrusted, opaque, and explicitly cross-site origins', () => {
    process.env.CLIENT_URL = 'https://app.example.test';
    const untrusted = run({ origin: 'https://evil.example', 'sec-fetch-site': 'same-site' });
    expect(untrusted).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
    const opaque = run({ origin: 'null' });
    expect(opaque).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
    const crossSite = run({ 'sec-fetch-site': 'cross-site' });
    expect(crossSite).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
  });
});
