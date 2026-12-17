import https from 'https';

export class SmsConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SmsConfigurationError';
  }
}

/** Ghasedak's OTP API adapter. Credentials and provider-specific details stay server-side. */
export class GhasedakSmsService {
  async sendOtp(phoneNumber: string, code: string): Promise<void> {
    if (process.env.NODE_ENV === 'test') return; // test-only mock; never a production fallback

    const apiKey = process.env.GHASEDAK_API_KEY;
    const template = process.env.GHASEDAK_OTP_TEMPLATE;
    const paramName = process.env.GHASEDAK_OTP_PARAM_NAME;
    if (!apiKey || !template || !paramName) {
      throw new SmsConfigurationError(
        'Ghasedak OTP is not configured (API key, template, and parameter are required).',
      );
    }

    const params: Record<string, string> = { receptor: phoneNumber, template, type: '1' };
    if (!/^param(?:[1-9]|10)$/.test(paramName)) {
      throw new SmsConfigurationError(
        'GHASEDAK_OTP_PARAM_NAME must identify a Ghasedak template parameter (param1–param10).',
      );
    }
    params[paramName] = code;

    const timeoutMs = Math.max(1000, Number(process.env.GHASEDAK_TIMEOUT_MS) || 10000);
    const payload = Buffer.from(JSON.stringify(params));
    await new Promise<void>((resolve, reject) => {
      const request = https.request(
        'https://gateway.ghasedak.me/rest/api/v1/WebService/SendOtpWithParams',
        {
          method: 'POST',
          headers: {
            Authorization: `ApiKey ${apiKey}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'Content-Length': payload.length,
          },
          timeout: timeoutMs,
        },
        (response) => {
          let data = '';
          response.setEncoding('utf8');
          response.on('data', (chunk) => (data += chunk));
          response.on('end', () => {
            let result: any;
            try {
              result = data ? JSON.parse(data) : {};
            } catch {
              result = {};
            }
            const status = response.statusCode || 0;
            const providerCodeValue = result?.result?.code ?? result?.code;
            const providerStatus = providerCodeValue === undefined ? 0 : Number(providerCodeValue);
            const providerFailed =
              providerCodeValue !== undefined &&
              (!Number.isFinite(providerStatus) ||
                (providerStatus !== 0 && (providerStatus < 200 || providerStatus >= 300)));
            if (status < 200 || status >= 300 || providerFailed) {
              // Do not include provider response body (it may contain PII or provider diagnostics).
              const reason =
                status === 401 || status === 403 || providerStatus === 401 || providerStatus === 403 ||
                /api.?key|unauthori[sz]ed|authentication/i.test(String(result?.result?.message || result?.message || ''))
                  ? 'invalid API key or unauthorized request'
                  : status === 429 || providerStatus === 429
                    ? 'provider rate limit exceeded'
                    : /credit|balance/i.test(
                          String(result?.result?.message || result?.message || ''),
                        )
                      ? 'insufficient provider credit'
                      : /template|param/i.test(
                            String(result?.result?.message || result?.message || ''),
                          )
                        ? 'invalid OTP template configuration'
                        : 'provider rejected the SMS request';
              return reject(
                new Error(`Ghasedak SMS failed: ${reason} (HTTP ${status || 'unknown'}).`),
              );
            }
            resolve();
          });
        },
      );
      request.on('timeout', () => request.destroy(new Error('Ghasedak SMS request timed out.')));
      request.on('error', (error) =>
        reject(new Error(`Ghasedak SMS network failure: ${error.message}`)),
      );
      request.end(payload);
    });
  }
}

export default new GhasedakSmsService();
