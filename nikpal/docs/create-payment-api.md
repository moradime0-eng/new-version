# Create Payment API

## URL

`POST /api/v1/payments`

## Authentication

```http
Authorization: Bearer YOUR_API_KEY
Content-Type: application/json
```

## Request Body

```json
{
  "amount": 500000,
  "orderId": "ORD-10025",
  "callbackUrl": "https://example.com/payment/callback"
}
```

`orderId` belongs to the merchant. NikPal generates its own payment identifier and bank order ID internally.

## Success Response

```json
{
  "success": true,
  "message": "درخواست پرداخت ایجاد شد.",
  "data": {
    "paymentId": "TXN-...",
    "orderId": "ORD-10025",
    "paymentUrl": "https://api.nikpal.ir/api/v1/payments/TXN-.../redirect"
  }
}
```

Open `data.paymentUrl` as a top-level navigation in the customer's browser. For ZarinPal, the URL opens a page on the registered payment domain, and that page sends the browser to the PSP.

When deploying NikPal behind a TLS-terminating proxy, set `PAYMENT_PUBLIC_ORIGIN` to the public HTTPS origin registered with the PSP. NikPal uses it for both `paymentUrl` and the callback it sends to the PSP. The `callbackUrl` in the request remains the merchant's return URL after NikPal processes the PSP callback.

## Error Response

```json
{
  "success": false,
  "message": "مبلغ پرداخت نامعتبر است.",
  "errors": {
    "code": "INVALID_AMOUNT"
  }
}
```

Common error codes: `INVALID_AMOUNT`, `INVALID_ORDER_ID`, `INVALID_CALLBACK_URL`, `MERCHANT_INACTIVE`, `NO_AVAILABLE_GATEWAY`, `NO_DEFAULT_GATEWAY`, and `PAYMENT_CREATE_FAILED`.

## cURL

```bash
curl -X POST "https://api.nikpal.ir/api/v1/payments" \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "amount": 500000,
    "orderId": "ORD-10025",
    "callbackUrl": "https://example.com/payment/callback"
  }'
```
