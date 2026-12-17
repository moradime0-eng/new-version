import https from 'https';
import http from 'http';
import { URL } from 'url';
import {
  GatewayDriver,
  CreatePaymentInput,
  CreatePaymentResult,
  VerifyPaymentInput,
  VerifyPaymentResult,
} from '../gateway-driver.interface';

const NAMESPACE = 'http://interfaces.core.sw.bps.com/';
const ENDPOINTS = {
  production: 'https://bpm.shaparak.ir/pgwchannel/services/pgw?wsdl',
  sandbox: 'https://bpm.shaparak.ir/pgwchannel/services/pgw?wsdl',
};

function esc(v: unknown): string {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function soapEnvelope(method: string, body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:int="${NAMESPACE}">
  <soapenv:Header/>
  <soapenv:Body>
    <int:${method}>
      ${body}
    </int:${method}>
  </soapenv:Body>
</soapenv:Envelope>`;
}

function extractTag(xml: string, tag: string): string | null {
  const m = xml.match(new RegExp(`<(?:(?:[A-Za-z0-9_\-]+):)?${tag}[^>]*>([\s\S]*?)</(?:(?:[A-Za-z0-9_\-]+):)?${tag}>`, 'i'));
  return m ? m[1].trim() : null;
}

function soapCall(endpoint: string, method: string, body: string, timeoutMs: number): Promise<{ statusCode: number; xml: string }> {
  const url = new URL(endpoint);
  const payload = soapEnvelope(method, body);
  const lib = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.request(
      {
        method: 'POST',
        hostname: url.hostname,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: url.pathname + url.search,
        headers: {
          'Content-Type': 'text/xml; charset=utf-8',
          SOAPAction: `"${NAMESPACE}${method}"`,
          'Content-Length': Buffer.byteLength(payload),
        },
        timeout: timeoutMs,
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ statusCode: res.statusCode ?? 0, xml: data }));
      }
    );
    req.on('timeout', () => req.destroy(new Error('TIMEOUT')));
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

function localDate(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

function localTime(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export interface MellatDriverConfig {
  terminalId: string;
  username: string;
  password: string;
  environment?: 'production' | 'sandbox';
}

export class MellatDriver implements GatewayDriver {
  private config: MellatDriverConfig;
  private environment: 'production' | 'sandbox';

  constructor(config: MellatDriverConfig) {
    this.config = config;
    this.environment = config.environment ?? 'production';
  }

  private get endpoint(): string {
    return ENDPOINTS[this.environment] ?? ENDPOINTS.production;
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
    const body = `
      <terminalId>${esc(this.config.terminalId)}</terminalId>
      <userName>${esc(this.config.username)}</userName>
      <userPassword>${esc(this.config.password)}</userPassword>
      <orderId>${esc(input.authority)}</orderId>
      <amount>${esc(Math.round(input.amount))}</amount>
      <localDate>${esc(localDate())}</localDate>
      <localTime>${esc(localTime())}</localTime>
      <additionalData>${esc(input.description ?? '')}</additionalData>
      <callBackUrl>${esc(input.callbackUrl)}</callBackUrl>
      <payerId>0</payerId>`;

    const res = await soapCall(this.endpoint, 'bpPayRequest', body, 30000);
    const raw = extractTag(res.xml, 'return') ?? '';
    const [code, refId] = raw.split(',');

    if (code === '0' && refId) {
      const paymentUrl = `https://bpm.shaparak.ir/pgwchannel/startpay.mellat?RefId=${refId}`;
      return { success: true, paymentUrl, token: refId, message: 'درخواست پرداخت با موفقیت ایجاد شد.' };
    }

    return {
      success: false,
      paymentUrl: '',
      message: `خطای Mellat: ${code}`,
      details: {
        providerCode: 'mellat',
        statusCode: code,
        rawResponse: res.xml,
      },
    };
  }

  async verifyPayment(input: VerifyPaymentInput): Promise<VerifyPaymentResult> {
    const body = `
      <terminalId>${esc(this.config.terminalId)}</terminalId>
      <userName>${esc(this.config.username)}</userName>
      <userPassword>${esc(this.config.password)}</userPassword>
      <orderId>0</orderId>
      <saleOrderId>0</saleOrderId>
      <saleReferenceId>${esc(input.authority)}</saleReferenceId>`;

    const res = await soapCall(this.endpoint, 'bpVerifyRequest', body, 30000);
    const code = extractTag(res.xml, 'return') ?? '';

    if (code === '0') {
      return { success: true, referenceNumber: input.authority, message: 'تراکنش تایید شد.' };
    }

    return { success: false, message: `خطای تایید: ${code}` };
  }
}
