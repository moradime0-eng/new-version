import { randomBytes } from 'node:crypto';
import { Request, Response } from 'express';
import { getConfig } from '../../platform/config/config';
import { sendError, sendSuccess } from '../../shared/api-response';
import { MerchantApiRequest } from '../auth/merchant-api.middleware';
import { paymentService } from './payment.service';

function publicBaseUrl(req: Request): string {
  return getConfig().server.paymentPublicOrigin ?? `${req.protocol}://${req.get('host')}`;
}

export class PublicPaymentController {
  async create(req: MerchantApiRequest, res: Response): Promise<Response> {
    const merchant = req.merchant;
    if (!merchant) return sendError(res, 401, 'کلید API معتبر نیست.', { code: 'UNAUTHENTICATED' });

    const baseUrl = publicBaseUrl(req);
    const result = await paymentService.requestPublicPayment({
      merchant,
      amount: Number(req.body.amount),
      merchantOrderId: String(req.body.orderId).trim(),
      callbackUrl: String(req.body.callbackUrl).trim(),
      internalCallbackUrl: `${baseUrl}/api/v1/payment/callback`,
    });

    if (!result.success) {
      const status = result.code === 'MERCHANT_INACTIVE' ? 403 : result.code === 'NO_AVAILABLE_GATEWAY' || result.code === 'NO_DEFAULT_GATEWAY' ? 409 : 400;
      return sendError(res, status, result.message ?? 'خطا در ایجاد پرداخت.', { code: result.code ?? 'PAYMENT_CREATE_FAILED' });
    }

    const paymentUrl = `${baseUrl}/api/v1/payments/${encodeURIComponent(result.authority)}/redirect`;
    return sendSuccess(res, 201, 'درخواست پرداخت ایجاد شد.', {
      paymentId: result.authority,
      orderId: req.body.orderId,
      paymentUrl,
    });
  }

  async redirect(req: Request, res: Response): Promise<Response> {
    const transaction = await paymentService.getByAuthority(String(req.params.paymentId));
    if (!transaction?.paymentUrl) return sendError(res, 404, 'لینک پرداخت یافت نشد.', { code: 'PAYMENT_NOT_FOUND' });

    res.set('Cache-Control', 'no-store');
    const gatewayUrl = URL.parse(transaction.paymentUrl);
    const isZarinPal = gatewayUrl?.origin === 'https://www.zarinpal.com' ||
      gatewayUrl?.origin === 'https://sandbox.zarinpal.com';
    if (!gatewayUrl || !isZarinPal || !gatewayUrl.pathname.startsWith('/pg/StartPay/')) {
      res.redirect(303, transaction.paymentUrl);
      return res;
    }

    // A redirect chain can keep the merchant's referrer. Load a NikPal document
    // first so the browser starts a new navigation from the registered domain.
    const nonce = randomBytes(16).toString('base64');
    const href = gatewayUrl.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
    return res.set({
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`,
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    }).type('html').send(`<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>ادامه پرداخت در زرین‌پال</title>
</head>
<body>
  <main>
    <h1>در حال انتقال به زرین‌پال</h1>
    <a id="gateway-link" href="${href}">ادامه پرداخت در زرین‌پال</a>
  </main>
  <script nonce="${nonce}">window.location.replace(document.getElementById('gateway-link').href);</script>
</body>
</html>`);
  }

  async status(req: MerchantApiRequest, res: Response): Promise<Response> {
    const merchant = req.merchant;
    if (!merchant) return sendError(res, 401, 'کلید API معتبر نیست.', { code: 'UNAUTHENTICATED' });

    const paymentId = String(req.params.paymentId ?? '').trim();
    if (!paymentId) return sendError(res, 422, 'شناسه پرداخت الزامی است.', { code: 'INVALID_PAYMENT_ID' });

    const transaction = await paymentService.getByMerchantAuthority(paymentId, merchant.merchantId);
    if (!transaction) {
      return sendError(res, 404, 'پرداخت موردنظر پیدا نشد.', { code: 'PAYMENT_NOT_FOUND' });
    }

    return sendSuccess(res, 200, 'وضعیت پرداخت دریافت شد.', {
      paymentId: transaction.authority,
      orderId: transaction.merchantOrderId ?? transaction.orderId,
      amount: transaction.amount,
      status: transaction.status === 'SUCCESS' ? 'PAID' : transaction.status === 'VERIFY_FAILED' || transaction.status === 'REQUEST_FAILED' || transaction.status === 'CALLBACK_FAILED' ? 'FAILED' : transaction.status,
      ...(transaction.referenceNumber ? { referenceId: transaction.referenceNumber } : {}),
      ...(transaction.createdAt ? { createdAt: transaction.createdAt } : {}),
      ...(transaction.paidAt ? { paidAt: transaction.paidAt } : {}),
    });
  }

  async verify(req: MerchantApiRequest, res: Response): Promise<Response> {
    const merchant = req.merchant;
    if (!merchant) return sendError(res, 401, 'کلید API معتبر نیست.', { code: 'UNAUTHENTICATED' });

    const paymentId = String(req.params.paymentId ?? '').trim();
    if (!paymentId) return sendError(res, 422, 'شناسه پرداخت الزامی است.', { code: 'INVALID_PAYMENT_ID' });

    const result = await paymentService.verifyPayment(paymentId, merchant.merchantId);
    const transaction = result.transaction;
    if (!transaction) return sendError(res, 404, result.message, { code: 'PAYMENT_NOT_FOUND' });

    return sendSuccess(res, 200, result.message, {
      paymentId: transaction.authority,
      orderId: transaction.merchantOrderId ?? transaction.orderId,
      status: transaction.status === 'SUCCESS' ? 'PAID' : transaction.status === 'VERIFY_FAILED' || transaction.status === 'REQUEST_FAILED' || transaction.status === 'CALLBACK_FAILED' ? 'FAILED' : transaction.status,
      amount: transaction.amount,
      ...(transaction.referenceNumber ? { referenceId: transaction.referenceNumber } : {}),
    });
  }
}

export const publicPaymentController = new PublicPaymentController();
