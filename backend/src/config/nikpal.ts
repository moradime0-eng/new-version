import dotenv from 'dotenv';
dotenv.config();

/** آدرس پایه سرور توسعه NikPal — فقط هنگام NIKPAL_SANDBOX=true استفاده می‌شود */
const DEFAULT_SANDBOX_BASE_URL = 'http://localhost:3000';

/**
 * آدرس پایه API پرداخت NikPal (Production)
 *
 * آدرس واقعی درگاه پرداخت: https://pay.mihanrayan.ir
 * در صورت راه‌اندازی زیردامنه اختصاصی، فقط NIKPAL_BASE_URL را در .env تنظیم کنید.
 */
const DEFAULT_PRODUCTION_BASE_URL = 'https://pay.mihanrayan.ir';

/** قالب URL بازگشتِ callback: چیزی مثل `${BACKEND_URL}/api/v1/payments/callback` */
const DEFAULT_FRONTEND_SUCCESS_URL = 'http://localhost:4200/payment/success';
const DEFAULT_FRONTEND_FAILURE_URL = 'http://localhost:4200/payment/failure';

const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_MAX_RETRIES = 2;

function isTruthyEnv(value: string | undefined): boolean {
  return value === 'true' || value === '1';
}

function normalizeUrl(value: string | undefined): string {
  return (value ?? '').trim().replace(/\/+$/, '');
}

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isLocalUrl(value: string): boolean {
  const url = parseUrl(value);
  if (!url) return false;
  return (
    url.hostname === 'localhost' ||
    url.hostname === '127.0.0.1' ||
    url.hostname === '::1' ||
    url.hostname === '0.0.0.0' ||
    url.hostname === '[::1]' ||
    url.hostname.endsWith('.localhost')
  );
}

function isHttpUrl(value: string): boolean {
  const url = parseUrl(value);
  return !!url && (url.protocol === 'http:' || url.protocol === 'https:');
}

function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}

/** آیا این URL در Production قابل قبول است؟ (فقط http/https و بدون localhost) */
function validateUrlForProduction(fieldName: string, value: string, errors: string[]): void {
  if (!value) {
    errors.push(`${fieldName} تنظیم نشده است.`);
    return;
  }
  if (!isHttpUrl(value)) {
    errors.push(`${fieldName} یک URL معتبر http/https نیست: "${value}"`);
    return;
  }
  if (isLocalUrl(value)) {
    errors.push(`${fieldName} در Production نباید localhost باشد: "${value}"`);
  }
}

/**
 * ⚙️ پیکربندی درگاه پرداخت NikPal
 *
 * - NIKPAL_API_KEY: کلید API پذیرنده (بدون آن پرداخت غیرفعال می‌شود — endpointها 503 برمی‌گردانند)
 * - NIKPAL_BASE_URL: آدرس پایه API در Production (پیش‌فرض: https://pay.mihanrayan.ir)
 * - NIKPAL_SANDBOX: در حالت 'true' به درگاه آزمایشی محلی (NIKPAL_SANDBOX_BASE_URL) وصل می‌شود
 * - NIKPAL_SANDBOX_BASE_URL: آدرس پایه درگاه آزمایشی (پیش‌فرض: http://localhost:3000)
 * - NIKPAL_CALLBACK_URL: آدرس بازگشت درگاه به بک‌اند پس از پرداخت (الزامی در Production)
 * - FRONTEND_PAYMENT_*: آدرس‌های بازگشت فرانت‌اند پس از پرداخت موفق/ناموفق (الزامی در Production)
 * - BACKEND_URL: آدرس عمومی بک‌اند — فقط برای ساخت callback پیش‌فرض در محیط توسعه
 */
const isSandbox = isTruthyEnv(process.env.NIKPAL_SANDBOX);

const sandboxBaseUrl = normalizeUrl(
  process.env.NIKPAL_SANDBOX_BASE_URL || DEFAULT_SANDBOX_BASE_URL,
);

const productionBaseUrl = normalizeUrl(
  process.env.NIKPAL_BASE_URL || DEFAULT_PRODUCTION_BASE_URL,
);

/** فقط در حالت sandbox؛ سپس پیش‌فرض localhost */
const frontendSuccessUrl = normalizeUrl(
  process.env.FRONTEND_PAYMENT_SUCCESS_URL || DEFAULT_FRONTEND_SUCCESS_URL,
);
const frontendFailureUrl = normalizeUrl(
  process.env.FRONTEND_PAYMENT_FAILURE_URL || DEFAULT_FRONTEND_FAILURE_URL,
);

const backendUrl = normalizeUrl(process.env.BACKEND_URL || '');

/**
 * آدرس callback: صراحتاً با NIKPAL_CALLBACK_URL ست می‌شود؛ در غیر این صورت
 * BACKEND_URL + مسیر ثابت می‌سازد. اگر هیچ‌کدام تنظیم نشده باشد در Production
 * اجازه نمی‌دهیم به localhost fallback کند (این آدرس درگاه روی آن Redirect می‌کند).
 */
const callbackUrl = normalizeUrl(
  process.env.NIKPAL_CALLBACK_URL || (backendUrl ? `${backendUrl}/api/v1/payments/callback` : ''),
);

export const nikpalConfig = {
  apiKey: process.env.NIKPAL_API_KEY || '',
  baseUrl: isSandbox ? sandboxBaseUrl : productionBaseUrl,
  callbackUrl,
  frontendSuccessUrl,
  frontendFailureUrl,
  isPaymentEnabled: !!process.env.NIKPAL_API_KEY,
  /** حالت آزمایشی: پرداخت‌ها روی درگاه sandbox نیک‌پال (localhost) انجام می‌شوند */
  isSandbox,
  /** حالت Production (NODE_ENV=production) — اعتبارسنجی خطا/هشدار جداگانه دارد */
  isProduction: isProduction(),
  timeout: DEFAULT_TIMEOUT_MS,
  maxRetries: DEFAULT_MAX_RETRIES,
  sandboxBaseUrl,
  productionBaseUrl,
};

export interface NikpalConfigValidation {
  /** آیا پرداخت در حالت فعلی قابل استفاده است؟ (errors خالی باشد) */
  valid: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * 🔎 اعتبارسنجی پیکربندی پرداخت نیک‌پال — قبل از شروع پرداخت‌ها باید اجرا شود.
 *
 * خطاها (errors): تنظیماتِ معیوبِ واقعی — پرداخت‌ها باید با 503 متوقف شوند و
 * لاگِ خطا نمایش داده شود.
 *
 * هشدارها (warnings): پرداخت غیرفعال شده یا تنظیمات توسعه‌ای در Production —
 * پرداخت ممکن است کار کند اما مشکلاتی دارد.
 *
 * @param env  متغیرهای محیطی که بررسی می‌شود (پیش‌فرض: process.env) — برای تست قابل تزریق است
 */
export function validateNikpalConfig(
  env: NodeJS.ProcessEnv = process.env,
): NikpalConfigValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const production = env.NODE_ENV === 'production';

  // ─── نیناپال واقعی/sandbox ───
  const sandboxFlag = isTruthyEnv(env.NIKPAL_SANDBOX);
  const baseUrl = normalizeUrl(
    sandboxFlag
      ? env.NIKPAL_SANDBOX_BASE_URL || DEFAULT_SANDBOX_BASE_URL
      : env.NIKPAL_BASE_URL || DEFAULT_PRODUCTION_BASE_URL,
  );

  if (!baseUrl) {
    errors.push('NIKPAL_BASE_URL تنظیم نشده است و آدرس پیش‌فرض هم معتبر نیست.');
  } else if (!isHttpUrl(baseUrl)) {
    errors.push(`NIKPAL_BASE_URL یک URL معتبر http/https نیست: "${baseUrl}"`);
  }

  // ─── sandbox در production ───
  if (sandboxFlag && production) {
    errors.push(
      'NIKPAL_SANDBOX=true در Production اشتباه است — پرداخت‌ها روی درگاه آزمایشی انجام می‌شوند. آن را برابر "false" قرار دهید.',
    );
  }

  // ─── callback URL ───
  // منطق fallback: NIKPAL_CALLBACK_URL > BACKEND_URL + مسیر ثابت > خالی
  const explicitCallback = normalizeUrl(env.NIKPAL_CALLBACK_URL || '');
  const backendUrlFromEnv = normalizeUrl(env.BACKEND_URL || '');
  const callbackUrl = explicitCallback || (backendUrlFromEnv ? `${backendUrlFromEnv}/api/v1/payments/callback` : '');

  if (production) {
    validateUrlForProduction('NIKPAL_CALLBACK_URL', callbackUrl, errors);
  } else if (!callbackUrl) {
    warnings.push('NIKPAL_CALLBACK_URL تنظیم نشده است — بازگشت callback به localhost پیش‌فرض می‌شود.');
  }

  // ─── آدرس‌های بازگشت فرانت‌اند ───
  const successUrl = normalizeUrl(env.FRONTEND_PAYMENT_SUCCESS_URL || '');
  const failureUrl = normalizeUrl(env.FRONTEND_PAYMENT_FAILURE_URL || '');

  if (production) {
    if (!successUrl) {
      errors.push('FRONTEND_PAYMENT_SUCCESS_URL تنظیم نشده است — Redirect موفق فرانت‌اند کار نمی‌کند.');
    } else {
      validateUrlForProduction('FRONTEND_PAYMENT_SUCCESS_URL', successUrl, errors);
    }
    if (!failureUrl) {
      errors.push('FRONTEND_PAYMENT_FAILURE_URL تنظیم نشده است — Redirect ناموفق فرانت‌اند کار نمی‌کند.');
    } else {
      validateUrlForProduction('FRONTEND_PAYMENT_FAILURE_URL', failureUrl, errors);
    }
  } else {
    if (!successUrl) warnings.push('FRONTEND_PAYMENT_SUCCESS_URL تنظیم نشده است (پیش‌فرض localhost).');
    if (!failureUrl) warnings.push('FRONTEND_PAYMENT_FAILURE_URL تنظیم نشده است (پیش‌فرض localhost).');
  }

  // ─── کلید API ───
  if (!env.NIKPAL_API_KEY) {
    warnings.push(
      'NIKPAL_API_KEY تنظیم نشده است — سیستم پرداخت غیرفعاله (endpointها 503 برمی‌گردانند).',
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * چاپ لاگ یک‌بار برای خروجی startup — خطاها با ❌ و هشدارها با ⚠️.
 * در Production خطاها به کاربران گفته می‌شوند که پرداخت کار نمی‌کند.
 */
export function logNikpalConfigValidation(env: NodeJS.ProcessEnv = process.env): NikpalConfigValidation {
  const validation = validateNikpalConfig(env);
  if (validation.errors.length === 0 && validation.warnings.length === 0) {
    console.log('✅ [PAYMENT] پیکربندی پرداخت NikPal معتبر است.');
    return validation;
  }
  if (validation.errors.length > 0) {
    console.error('\n❌ [PAYMENT] پیکربندی پرداخت NikPal نامعتبر است:');
    validation.errors.forEach((e) => console.error(`   ✗ ${e}`));
  }
  if (validation.warnings.length > 0) {
    console.warn('\n⚠️ [PAYMENT] هشدارهای پیکربندی پرداخت NikPal:');
    validation.warnings.forEach((w) => console.warn(`   ⚠ ${w}`));
  }
  return validation;
}

export default nikpalConfig;