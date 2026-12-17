export type TrustProxyValue = boolean | number | string[];

/**
 * Parse Express TRUST_PROXY configuration without treating the string "1" as an IP.
 * Use a hop count matching the deployed reverse-proxy topology; avoid `true` unless
 * every upstream proxy is trusted and sanitizes forwarded headers.
 */
export function parseTrustProxySetting(value: string | undefined): TrustProxyValue | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const normalized = value.trim();
  if (/^true$/i.test(normalized)) return true;
  if (/^false$/i.test(normalized)) return false;
  if (/^[+-]?\d+$/.test(normalized)) {
    const hops = Number(normalized);
    if (!Number.isSafeInteger(hops) || hops < 0) throw new Error('TRUST_PROXY hop count must be a non-negative safe integer.');
    return hops;
  }
  if (/^[+-]?(?:\d+\.\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(normalized)) {
    throw new Error('TRUST_PROXY hop count must be an integer.');
  }

  const entries = normalized.split(',').map((entry) => entry.trim()).filter(Boolean);
  if (entries.length === 0) throw new Error('TRUST_PROXY must contain a hop count, boolean, IP/subnet, or named range.');
  // Use Express's proxy-address parser at startup so invalid CIDRs / names do not
  // defer an exception until the first request that reads req.ip.
  const proxyAddr = require('proxy-addr') as { compile: (ranges: string[]) => unknown };
  proxyAddr.compile(entries);
  return entries;
}
