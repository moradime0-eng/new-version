import { parseTrustProxySetting } from '../utils/trustProxy';

describe('TRUST_PROXY parsing', () => {
  it.each([
    ['0', 0],
    ['1', 1],
    [' 2 ', 2],
  ])('parses hop-count setting %s as a number', (input, expected) => {
    expect(parseTrustProxySetting(input)).toBe(expected);
  });

  it('accepts explicit booleans and proxy address lists', () => {
    expect(parseTrustProxySetting('true')).toBe(true);
    expect(parseTrustProxySetting('false')).toBe(false);
    expect(parseTrustProxySetting('10.0.0.1, 10.0.0.0/8')).toEqual(['10.0.0.1', '10.0.0.0/8']);
  });

  it('leaves an unset value untouched and rejects unsafe numeric values', () => {
    expect(parseTrustProxySetting(undefined)).toBeUndefined();
    expect(parseTrustProxySetting('')).toBeUndefined();
    expect(() => parseTrustProxySetting('-1')).toThrow();
    expect(() => parseTrustProxySetting('1.5')).toThrow();
    expect(() => parseTrustProxySetting('not-a-proxy-range')).toThrow();
    expect(() => parseTrustProxySetting('9007199254740992')).toThrow();
  });
});
