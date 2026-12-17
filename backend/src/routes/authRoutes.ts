import { Router, Request, Response, NextFunction } from 'express';
import {
  logout,
  refreshToken,
  forgotPassword,
  resetPassword,
  changePassword,
  completeRegistration,
} from '../controllers/authController';
import { validate } from '../middlewares/validate';
import { authenticate } from '../middlewares/auth';
import {
  forgotPasswordValidator,
  resetPasswordValidator,
  changePasswordValidator,
  refreshTokenValidator,
} from '../validators/authValidator';
import { authLimiter, registerLimiter, resetLimiter } from '../middlewares/rateLimiter';
import passport from 'passport';
import { ApiError } from '../utils/ApiError';
import { ApiResponse } from '../utils/ApiResponse';
import User from '../models/User';
import crypto from 'crypto';
import OAuthTicket from '../models/OAuthTicket';
import {
  sendAuthChallenge,
  verifyAuthChallenge,
  completeAuth,
  sendRecoveryChallenge,
  completeRecovery,
} from '../controllers/authChallengeController';
import { authChallengeLimiter } from '../middlewares/rateLimiter';
import { requireTrustedOrigin } from '../middlewares/requireTrustedOrigin';

const router = Router();

// OTP-first unified authentication flow. Recovery challenges use their own purpose and
// completion endpoint so they can never be replayed as a login or registration challenge.
router.post('/challenges/send', authChallengeLimiter, sendAuthChallenge);
router.post('/challenges/verify', authChallengeLimiter, verifyAuthChallenge);
router.post('/registration/complete', requireTrustedOrigin, authChallengeLimiter, completeAuth);
router.post('/login/complete', requireTrustedOrigin, authChallengeLimiter, completeAuth);
router.post('/recovery/challenges/send', requireTrustedOrigin, authChallengeLimiter, sendRecoveryChallenge);
router.post('/recovery/challenges/verify', requireTrustedOrigin, authChallengeLimiter, verifyAuthChallenge);
router.post('/recovery/complete', requireTrustedOrigin, authChallengeLimiter, completeRecovery);

// ==================== First User Check (public) ====================
// Used by frontend register page to detect if first user should be admin
router.get('/check-first-user', async (_req, res) => {
  // Count only active users (excludes temp placeholder accounts)
  const userCount = await User.countDocuments({ isActive: true });
  return ApiResponse.success(res, { isFirstUser: userCount === 0 }, 'OK');
});

// ==================== Registration ====================
router.post('/register', registerLimiter, (_req, res) =>
  ApiResponse.error(res, 'برای ساخت حساب از فرایند تأیید یک‌بارمصرف استفاده کنید.', 410),
);

// ==================== Login ====================
router.post('/login', authLimiter, (_req, res) =>
  ApiResponse.error(res, 'برای ورود از فرایند تأیید یک‌بارمصرف استفاده کنید.', 410),
);
router.post('/logout', requireTrustedOrigin, logout);
router.post('/refresh-token', requireTrustedOrigin, validate(refreshTokenValidator), refreshToken);

// ==================== Forgot / Reset Password (OTP-based) ====================
router.post('/forgot-password', authLimiter, authChallengeLimiter, validate(forgotPasswordValidator), forgotPassword);
router.post('/reset-password', resetLimiter, authChallengeLimiter, validate(resetPasswordValidator), resetPassword);

// ==================== Change Password (logged-in) ====================
router.post('/change-password', requireTrustedOrigin, authenticate, validate(changePasswordValidator), changePassword);

// ==================== Complete Registration (OAuth role selection) ====================
router.post('/complete-registration', requireTrustedOrigin, authenticate, completeRegistration);

// OAuth state is stored in a short-lived HttpOnly cookie and independently compared
// with the callback parameter before Passport processes the identity.
const frontendUrl = () => process.env.FRONTEND_URL || process.env.CLIENT_URL || 'http://localhost:4200';
const validReturnUrl = (value: unknown) => typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/auth') ? value : '/';
const oauthCookieOptions = () => ({ httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax' as const, path: '/api/v1/auth', maxAge: 10 * 60_000 });
const ensureOAuthConfigured = (provider: 'github' | 'google') => (_req: Request, _res: Response, next: NextFunction) => {
  if (!process.env[`${provider.toUpperCase()}_CLIENT_ID`] || !process.env[`${provider.toUpperCase()}_CLIENT_SECRET`]) {
    return next(ApiError.badRequest(`ورود با ${provider} پیکربندی نشده است.`));
  }
  next();
};
const beginOAuth = (provider: 'github' | 'google') => (req: Request, res: Response, next: NextFunction) => {
  const state = crypto.randomBytes(32).toString('hex');
  res.cookie(`oauth_state_${provider}`, state, oauthCookieOptions());
  res.cookie(`oauth_return_${provider}`, validReturnUrl(req.query.returnUrl), oauthCookieOptions());
  const options: any = { session: false, state };
  if (provider === 'github') options.scope = ['user:email'];
  else options.scope = ['profile', 'email'];
  passport.authenticate(provider, options)(req, res, next);
};
const validateOAuthState = (provider: 'github' | 'google') => (req: Request, res: Response, next: NextFunction) => {
  if (req.query.error) {
    res.clearCookie(`oauth_state_${provider}`, { path: '/api/v1/auth' });
    res.clearCookie(`oauth_return_${provider}`, { path: '/api/v1/auth' });
    return res.redirect(`${frontendUrl()}/auth/login?error=oauth_cancelled`);
  }
  const expected = req.cookies?.[`oauth_state_${provider}`];
  const received = req.query.state;
  res.clearCookie(`oauth_state_${provider}`, { path: '/api/v1/auth' });
  if (typeof expected !== 'string' || typeof received !== 'string' || expected.length !== received.length ||
      !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(received))) {
    res.clearCookie(`oauth_return_${provider}`, { path: '/api/v1/auth' });
    return next(ApiError.unauthorized('درخواست OAuth نامعتبر یا تکراری است.'));
  }
  next();
};
const finishOAuth = (provider: 'github' | 'google') => (req: Request, res: Response, next: NextFunction) => {
  passport.authenticate(provider, { session: false }, async (err: any, identity: any, info: any) => {
    const returnUrl = validReturnUrl(req.cookies?.[`oauth_return_${provider}`]);
    res.clearCookie(`oauth_return_${provider}`, { path: '/api/v1/auth' });
    if (err || !identity || identity.authProvider !== provider || typeof identity.providerId !== 'string') {
      return res.redirect(`${frontendUrl()}/auth/login?error=${provider}_failed`);
    }
    try {
      const ticketId = crypto.randomBytes(32).toString('hex');
      await OAuthTicket.create({
        _id: crypto.createHash('sha256').update(ticketId).digest('hex'),
        provider,
        providerId: identity.providerId,
        ...(identity.existingUserId ? { userId: identity.existingUserId } : {}),
        displayName: String(identity.displayName || 'کاربر همایون').slice(0, 100),
        ...(identity.avatar ? { avatar: String(identity.avatar).slice(0, 1000) } : {}),
        returnUrl,
      });
      return res.redirect(`${frontendUrl()}/auth/login?oauthTicket=${encodeURIComponent(ticketId)}`);
    } catch (error) { return next(error); }
  })(req, res, next);
};

router.get('/google', ensureOAuthConfigured('google'), beginOAuth('google'));
router.get('/google/callback', validateOAuthState('google'), finishOAuth('google'));
router.get('/github', ensureOAuthConfigured('github'), beginOAuth('github'));
router.get('/github/callback', ensureOAuthConfigured('github'), validateOAuthState('github'), finishOAuth('github'));

export default router;
