import {
  isValidIranianMobile,
  normalizeAuthEmail,
  normalizeDigits,
  normalizeIranianMobile,
} from '../utils/authIdentifiers';
import {
  GhasedakSmsService,
  SmsConfigurationError,
  validateGhasedakConfiguration,
} from '../services/ghasedakSms.service';

describe('auth identifier normalization', () => {
  it.each([
    ['09123456789', '09123456789'],
    ['+989123456789', '09123456789'],
    ['00989123456789', '09123456789'],
    ['۰۹۱۲ ۳۴۵ ۶۷۸۹', '09123456789'],
    ['٠٩١٢٣٤٥٦٧٨٩', '09123456789'],
  ])('normalizes Iranian mobile input', (input, expected) => {
    expect(normalizeIranianMobile(input)).toBe(expected);
    expect(isValidIranianMobile(expected)).toBe(true);
  });

  it('rejects non-Iranian or malformed numbers and normalizes email', () => {
    expect(isValidIranianMobile(normalizeIranianMobile('+12025550123'))).toBe(false);
    expect(isValidIranianMobile('0912345678')).toBe(false);
    expect(normalizeAuthEmail('  USER@Example.COM ')).toBe('user@example.com');
    expect(normalizeDigits('۱۲٣')).toBe('123');
  });
});

describe('Ghasedak SMS adapter', () => {
  it('accepts an entirely absent optional configuration outside production', () => {
    const previous = [process.env.GHASEDAK_API_KEY, process.env.GHASEDAK_OTP_TEMPLATE, process.env.GHASEDAK_OTP_PARAM_NAME];
    delete process.env.GHASEDAK_API_KEY;
    delete process.env.GHASEDAK_OTP_TEMPLATE;
    process.env.GHASEDAK_OTP_PARAM_NAME = 'param1';
    try {
      expect(() => validateGhasedakConfiguration()).not.toThrow();
      expect(() => validateGhasedakConfiguration(true)).toThrow(SmsConfigurationError);
    } finally {
      [process.env.GHASEDAK_API_KEY, process.env.GHASEDAK_OTP_TEMPLATE, process.env.GHASEDAK_OTP_PARAM_NAME] = previous;
    }
  });

  it('rejects partial or malformed provider settings without exposing secrets', () => {
    const previous = {
      key: process.env.GHASEDAK_API_KEY,
      template: process.env.GHASEDAK_OTP_TEMPLATE,
      param: process.env.GHASEDAK_OTP_PARAM_NAME,
      timeout: process.env.GHASEDAK_TIMEOUT_MS,
    };
    process.env.GHASEDAK_API_KEY = 'secret-test-value';
    process.env.GHASEDAK_OTP_TEMPLATE = 'otp-template';
    process.env.GHASEDAK_OTP_PARAM_NAME = 'variable1';
    process.env.GHASEDAK_TIMEOUT_MS = 'garbage';
    try {
      expect(() => validateGhasedakConfiguration(true)).toThrow(SmsConfigurationError);
      expect(() => validateGhasedakConfiguration(true)).toThrow('param1 through param10');
      process.env.GHASEDAK_OTP_PARAM_NAME = 'param1';
      expect(() => validateGhasedakConfiguration(true)).toThrow('GHASEDAK_TIMEOUT_MS');
    } finally {
      if (previous.key === undefined) delete process.env.GHASEDAK_API_KEY; else process.env.GHASEDAK_API_KEY = previous.key;
      if (previous.template === undefined) delete process.env.GHASEDAK_OTP_TEMPLATE; else process.env.GHASEDAK_OTP_TEMPLATE = previous.template;
      if (previous.param === undefined) delete process.env.GHASEDAK_OTP_PARAM_NAME; else process.env.GHASEDAK_OTP_PARAM_NAME = previous.param;
      if (previous.timeout === undefined) delete process.env.GHASEDAK_TIMEOUT_MS; else process.env.GHASEDAK_TIMEOUT_MS = previous.timeout;
    }
  });

  it('uses only the test mock in automated test mode', async () => {
    await expect(
      new GhasedakSmsService().sendOtp('09123456789', '123456'),
    ).resolves.toBeUndefined();
  });

  it('fails clearly when provider configuration is absent outside tests', async () => {
    const previousMode = process.env.NODE_ENV;
    const previous = {
      key: process.env.GHASEDAK_API_KEY,
      template: process.env.GHASEDAK_OTP_TEMPLATE,
      param: process.env.GHASEDAK_OTP_PARAM_NAME,
    };
    process.env.NODE_ENV = 'production';
    delete process.env.GHASEDAK_API_KEY;
    delete process.env.GHASEDAK_OTP_TEMPLATE;
    delete process.env.GHASEDAK_OTP_PARAM_NAME;
    try {
      await expect(
        new GhasedakSmsService().sendOtp('09123456789', '123456'),
      ).rejects.toBeInstanceOf(SmsConfigurationError);
    } finally {
      if (previousMode === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousMode;
      if (previous.key === undefined) delete process.env.GHASEDAK_API_KEY;
      else process.env.GHASEDAK_API_KEY = previous.key;
      if (previous.template === undefined) delete process.env.GHASEDAK_OTP_TEMPLATE;
      else process.env.GHASEDAK_OTP_TEMPLATE = previous.template;
      if (previous.param === undefined) delete process.env.GHASEDAK_OTP_PARAM_NAME;
      else process.env.GHASEDAK_OTP_PARAM_NAME = previous.param;
    }
  });
});
