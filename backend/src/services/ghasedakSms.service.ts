import axios from 'axios';
import GhasedakSdk from 'ghasedaksms';

export class SmsConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SmsConfigurationError';
  }
}

export type SmsFailureCategory = 'provider-rejected-request' | 'network-failure' | 'invalid-provider-response';

export class SmsDeliveryError extends Error {
  constructor(public readonly category: SmsFailureCategory) {
    super(`Ghasedak SMS failed: ${category}.`);
    this.name = 'SmsDeliveryError';
  }
}

export interface GhasedakOtpCommand {
  receptors: Array<{ mobile: string }>;
  templateName: string;
  inputs: Array<{ param: string; value: string }>;
  udh: boolean;
}

export interface GhasedakClient {
  sendOtpSms(command: GhasedakOtpCommand): Promise<unknown>;
}

export type GhasedakClientFactory = (apiKey: string) => GhasedakClient;

const defaultClientFactory: GhasedakClientFactory = (apiKey) => new GhasedakSdk(apiKey);

export function validateGhasedakConfiguration(requireAll = false): void {
  const apiKey = process.env.GHASEDAK_API_KEY?.trim();
  const template = process.env.GHASEDAK_OTP_TEMPLATE?.trim();
  const paramName = process.env.GHASEDAK_OTP_PARAM_NAME?.trim();
  // A sample/local config may specify a parameter name without enabling SMS.
  if (!apiKey && !template && !requireAll) return;
  if (!apiKey || !template || !paramName) {
    throw new SmsConfigurationError(
      'Ghasedak OTP requires API key, template, and input parameter settings together.',
    );
  }
  if (template.length > 128 || /[\u0000-\u001f\u007f]/.test(template)) {
    throw new SmsConfigurationError('GHASEDAK_OTP_TEMPLATE must be a valid template name.');
  }
  if (paramName.length > 100 || /[\u0000-\u001f\u007f]/.test(paramName)) {
    throw new SmsConfigurationError('GHASEDAK_OTP_PARAM_NAME must match a parameter name in the Ghasedak template.');
  }
  const timeout = process.env.GHASEDAK_TIMEOUT_MS;
  if (timeout !== undefined && timeout.trim() !== '') {
    const value = Number(timeout);
    if (!Number.isSafeInteger(value) || value < 1000 || value > 60000) {
      throw new SmsConfigurationError('GHASEDAK_TIMEOUT_MS must be an integer from 1000 to 60000.');
    }
  }
}

function parseProviderResponse(response: unknown): Record<string, any> {
  let parsed = response;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      throw new SmsDeliveryError('invalid-provider-response');
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SmsDeliveryError('invalid-provider-response');
  }
  return parsed as Record<string, any>;
}

function ensureAccepted(response: unknown): void {
  const result = parseProviderResponse(response);
  if (result.isSuccess === false || result.success === false) {
    throw new SmsDeliveryError('provider-rejected-request');
  }
  if (typeof result.statusCode === 'number' && result.statusCode >= 400) {
    throw new SmsDeliveryError('provider-rejected-request');
  }

  const providerCodeValue = result.result?.code ?? result.code;
  if (providerCodeValue !== undefined && providerCodeValue !== null && providerCodeValue !== '') {
    const providerCode = Number(providerCodeValue);
    if (!Number.isFinite(providerCode) ||
        (providerCode !== 0 && (providerCode < 200 || providerCode >= 300))) {
      throw new SmsDeliveryError('provider-rejected-request');
    }
  }
}

/** Uses Ghasedak's supported Node SDK and its named-input OTP endpoint. */
export class GhasedakSmsService {
  constructor(private readonly createClient: GhasedakClientFactory = defaultClientFactory) {}

  async sendOtp(phoneNumber: string, code: string): Promise<void> {
    if (process.env.NODE_ENV === 'test') return; // test-only mock; never a production fallback

    validateGhasedakConfiguration(true);
    const apiKey = process.env.GHASEDAK_API_KEY!.trim();
    const templateName = process.env.GHASEDAK_OTP_TEMPLATE!.trim();
    const paramName = process.env.GHASEDAK_OTP_PARAM_NAME!.trim();
    const timeoutMs = Number(process.env.GHASEDAK_TIMEOUT_MS) || 10000;

    // The current SDK does not expose per-request Axios options. Its only HTTP
    // dependency is Axios, so apply safe defaults before invoking its request:
    // bounded wait/body size and no redirects (prevents forwarding ApiKey elsewhere).
    axios.defaults.timeout = timeoutMs;
    axios.defaults.maxRedirects = 0;
    axios.defaults.maxContentLength = 32 * 1024;
    axios.defaults.maxBodyLength = 32 * 1024;

    const command: GhasedakOtpCommand = {
      receptors: [{ mobile: phoneNumber }],
      templateName,
      inputs: [{ param: paramName, value: code }],
      udh: false,
    };

    try {
      const response = await this.createClient(apiKey).sendOtpSms(command);
      ensureAccepted(response);
    } catch (error) {
      if (error instanceof SmsDeliveryError) throw error;
      // The SDK's rejected response object may contain provider text. Discard it.
      throw new SmsDeliveryError('network-failure');
    }
  }
}

export default new GhasedakSmsService();
