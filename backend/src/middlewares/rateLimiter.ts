import rateLimit from 'express-rate-limit';
import { Request, Response, NextFunction } from 'express';
import redis from '../config/redis';

// Development: no limit for legacy endpoints; production uses strict limits.
const isDevelopment = process.env.NODE_ENV === 'development';

const createLimiter = (windowMs: number, max: number, message: string) => {
  if (isDevelopment) return (_req: Request, _res: Response, next: NextFunction) => next();
  return rateLimit({
    windowMs,
    max,
    message: { success: false, message },
    standardHeaders: true,
    legacyHeaders: false,
  });
};

export const generalLimiter = createLimiter(15 * 60 * 1000, 10000, 'تعداد درخواست‌ها از حد مجاز گذشته است. لطفاً بعداً تلاش کنید.');
export const authLimiter = createLimiter(15 * 60 * 1000, 1000, 'تلاش‌های ورود زیاد است. لطفاً ۱۵ دقیقه صبر کنید.');
export const registerLimiter = createLimiter(60 * 60 * 1000, 100, 'تعداد ثبت‌نام‌ها از حد مجاز گذشته است. لطفاً یک ساعت صبر کنید.');
export const resetLimiter = createLimiter(15 * 60 * 1000, 100, 'تلاش‌های بازیابی رمز عبور زیاد است. لطفاً بعداً تلاش کنید.');
export const apiLimiter = createLimiter(15 * 60 * 1000, 10000, 'تعداد درخواست‌های API از حد مجاز گذشته است.');
export const uploadLimiter = createLimiter(60 * 60 * 1000, 500, 'تعداد آپلود فایل از حد مجاز (۵۰۰ در ساعت) گذشته است.');

// OTP endpoints use a shared Redis fixed-window counter when available, and a
// process-local express-rate-limit fallback if Redis is unavailable.
const otpWindowMs = 15 * 60 * 1000;
const otpIpMax = Number(process.env.AUTH_OTP_IP_MAX) || 20;
const otpFallback = rateLimit({
  windowMs: otpWindowMs,
  max: otpIpMax,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'درخواست‌های کد تأیید از حد مجاز گذشته است.' },
});
export const authChallengeLimiter = async (req: Request, res: Response, next: NextFunction) => {
  if (process.env.NODE_ENV === 'test') return next();
  if (redis.isConnected && redis.client) {
    try {
      const window = Math.floor(Date.now() / otpWindowMs);
      const key = `auth:otp:ip:${req.ip}:${window}`;
      const count = await redis.client.incr(key);
      if (count === 1) await redis.client.pexpire(key, otpWindowMs);
      if (count > otpIpMax) return res.status(429).json({ success: false, message: 'درخواست‌های کد تأیید از حد مجاز گذشته است.' });
      return next();
    } catch { return otpFallback(req, res, next); }
  }
  return otpFallback(req, res, next);
};
