import { Request, Response } from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { asyncHandler } from '../middlewares/asyncHandler';
import { ApiError } from '../utils/ApiError';
import { ApiResponse } from '../utils/ApiResponse';
import AuthChallenge, { AuthChallengeChannel, AuthChallengePurpose } from '../models/AuthChallenge';
import User from '../models/User';
import OAuthTicket from '../models/OAuthTicket';
import EmailService from '../config/email';
import { otpEmailTemplate } from '../utils/emailTemplates';
import GhasedakSmsService, { SmsConfigurationError } from '../services/ghasedakSms.service';
import { generateTokenPair } from '../utils/tokenUtils';
import { sanitizeUser } from '../utils/helpers';
import { UserRole } from '../types';
import {
  isValidIranianMobile,
  normalizeAuthEmail,
  normalizeDigits,
  normalizeIranianMobile,
} from '../utils/authIdentifiers';

const GENERIC_SENT = 'اگر اطلاعات واردشده معتبر باشد، کد تأیید ارسال شده است.';
const identifierHash = (identifier: string) =>
  crypto.createHash('sha256').update(identifier).digest('hex');
const codeDigest = (challengeId: string, code: string) =>
  crypto
    .createHmac('sha256', process.env.JWT_REFRESH_SECRET || 'development-only-change-me')
    .update(`${challengeId}:${code}`)
    .digest();
const continuationSecret = () =>
  process.env.AUTH_CONTINUATION_SECRET ||
  crypto
    .createHmac('sha256', process.env.JWT_REFRESH_SECRET || 'development-only-change-me')
    .update('auth-continuation-v1')
    .digest('hex');
const asciiDigits = normalizeDigits;
const canonicalPhone = normalizeIranianMobile;
const validIranianPhone = isValidIranianMobile;
const normalizedEmail = normalizeAuthEmail;
const newOtp = () => crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
const cookieOptions = (maxAge: number) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: (process.env.NODE_ENV === 'production' ? 'none' : 'lax') as 'none' | 'lax',
  path: '/',
  maxAge,
});

export const sendAuthChallenge = asyncHandler(async (req: Request, res: Response) => {
  let channel = req.body.channel as AuthChallengeChannel;
  let rawIdentifier = req.body.identifier as unknown;
  const oauthTicketId = typeof req.body.oauthTicket === 'string' ? req.body.oauthTicket : undefined;
  const ticket = oauthTicketId ? await OAuthTicket.findById(identifierHash(oauthTicketId)) : null;
  if (
    oauthTicketId &&
    (!ticket || ticket.consumedAt || ticket.createdAt.getTime() < Date.now() - 10 * 60_000)
  ) {
    throw ApiError.unauthorized('درخواست ورود با ارائه‌دهنده منقضی شده است.');
  }
  if (ticket?.userId && (typeof rawIdentifier !== 'string' || !rawIdentifier.trim())) {
    const linkedUser = await User.findById(ticket.userId).select(
      'email phone isEmailVerified isPhoneVerified',
    );
    if (
      linkedUser?.isEmailVerified &&
      linkedUser.email &&
      !linkedUser.email.endsWith('@mobile.homayoon.invalid')
    ) {
      channel = 'email';
      rawIdentifier = linkedUser.email;
    } else if (linkedUser?.isPhoneVerified && linkedUser.phone) {
      channel = 'phone';
      rawIdentifier = linkedUser.phone;
    } else {
      throw ApiError.badRequest(
        'برای این حساب راه ارتباطی تأییدشده‌ای موجود نیست؛ ایمیل یا موبایل خود را وارد کنید.',
      );
    }
  }
  if (channel !== 'email' && channel !== 'phone')
    throw ApiError.badRequest('روش احراز هویت معتبر نیست.');
  if (typeof rawIdentifier !== 'string') throw ApiError.badRequest('شناسهٔ ورود معتبر نیست.');
  const identifier =
    channel === 'email' ? normalizedEmail(rawIdentifier) : canonicalPhone(rawIdentifier);
  if (
    channel === 'email' &&
    (identifier.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier))
  ) {
    throw ApiError.badRequest('ایمیل معتبر نیست.');
  }
  if (channel === 'phone' && !validIranianPhone(identifier))
    throw ApiError.badRequest('شماره موبایل معتبر نیست.');

  const filter = channel === 'email' ? { email: identifier } : { phone: identifier };
  const user = ticket?.userId
    ? await User.findById(ticket.userId).select(
        'isActive isBanned isEmailVerified isPhoneVerified fullName githubId email phone',
      )
    : await User.findOne(filter).select(
        'isActive isBanned isEmailVerified isPhoneVerified fullName githubId email phone',
      );
  if (ticket?.userId) {
    const matchesVerifiedAccountContact = !!user && (
      (channel === 'email' && user.isEmailVerified && !!user.email &&
        !user.email.endsWith('@mobile.homayoon.invalid') && normalizedEmail(user.email) === identifier) ||
      (channel === 'phone' && user.isPhoneVerified && !!user.phone &&
        canonicalPhone(user.phone) === identifier)
    );
    if (!matchesVerifiedAccountContact) {
      throw ApiError.forbidden('ورود با حساب متصل‌شده فقط از طریق ایمیل یا موبایل تأییدشدهٔ همین حساب امکان‌پذیر است.');
    }
  }
  const purpose: AuthChallengePurpose = ticket ? 'github' : user ? 'login' : 'registration';
  const cooldown = await AuthChallenge.findOne({
    identifier,
    createdAt: { $gt: new Date(Date.now() - 60_000) },
  }).sort({ createdAt: -1 });
  if (cooldown) throw ApiError.tooManyRequests('برای ارسال دوبارهٔ کد، ۶۰ ثانیه صبر کنید.');
  const hourlyMax = Math.max(1, Math.min(20, Number(process.env.AUTH_OTP_MAX_PER_HOUR) || 5));
  const sendsThisHour = await AuthChallenge.countDocuments({
    identifier,
    createdAt: { $gt: new Date(Date.now() - 60 * 60_000) },
  });
  if (sendsThisHour >= hourlyMax)
    throw ApiError.tooManyRequests('تعداد درخواست‌های کد تأیید بیش از حد مجاز است.');

  // Invalidate existing active challenges first. The unique activeKey index prevents
  // two concurrent sends for the same purpose/identifier from both remaining usable.
  await AuthChallenge.updateMany(
    { identifier, purpose, consumedAt: { $exists: false } },
    {
      $set: { expiresAt: new Date(0), continuationExpiresAt: new Date(0) },
      $unset: { continuationHash: 1, codeHash: 1, activeKey: 1 },
    },
  );
  const challengeId = crypto.randomUUID();
  const code = newOtp();
  let challenge;
  try {
    challenge = await AuthChallenge.create({
      _id: challengeId,
      identifier,
      channel,
      purpose,
      codeHash: codeDigest(challengeId, code).toString('hex'),
      expiresAt: new Date(Date.now() + 5 * 60_000),
      lastSentAt: new Date(),
      attempts: 0,
      userId: ticket?.userId || user?._id,
      oauthTicketId: ticket?._id,
      oauthLinked: !!ticket?.userId,
      activeKey: `${purpose}:${identifier}`,
    });
  } catch (error: any) {
    if (error?.code === 11000) throw ApiError.tooManyRequests('درخواست ارسال کد در حال پردازش است؛ کمی بعد دوباره تلاش کنید.');
    throw error;
  }

  try {
    if (channel === 'email') {
      await EmailService.sendEmail({
        to: identifier,
        subject: 'کد تأیید همایون',
        html: otpEmailTemplate(user?.fullName || 'کاربر همایون', code, 'register'),
      });
    } else {
      await GhasedakSmsService.sendOtp(identifier, code);
    }
  } catch (error) {
    await AuthChallenge.updateOne(
      { _id: challengeId },
      { $unset: { codeHash: 1, activeKey: 1 }, $set: { expiresAt: new Date(0) } },
    );
    if (channel === 'phone' && !(error instanceof SmsConfigurationError)) {
      // Log only a fixed diagnostic category; never log recipient, OTP, provider body,
      // API key, or arbitrary error text.
      const safeMessage = error instanceof Error ? error.message : '';
      const category = safeMessage.startsWith('Ghasedak SMS failed:')
        ? 'provider-rejected-request'
        : safeMessage.startsWith('Ghasedak SMS network failure:')
          ? 'network-failure'
          : safeMessage.includes('timed out')
            ? 'timeout'
            : 'provider-error';
      console.error('❌ Ghasedak OTP delivery failed (sensitive details redacted).', { category });
    }
    if (error instanceof SmsConfigurationError)
      throw ApiError.internal('ارسال پیامک در حال حاضر پیکربندی نشده است.');
    // Provider details, recipient, and OTP are intentionally not exposed to clients.
    throw ApiError.internal('ارسال کد تأیید انجام نشد. لطفاً کمی بعد دوباره تلاش کنید.');
  }

  res.setHeader('Cache-Control', 'no-store');
  const maskedIdentifier =
    channel === 'email'
      ? `${identifier.slice(0, 1)}***@${identifier.split('@')[1]}`
      : `••••••${identifier.slice(-4)}`;
  return ApiResponse.success(
    res,
    {
      challengeId: challenge._id,
      expiresInSeconds: 300,
      resendAfterSeconds: 60,
      channel,
      maskedIdentifier,
    },
    GENERIC_SENT,
  );
});


const recoveryResponse = (res: Response, challengeId: string, channel: AuthChallengeChannel, identifier: string) => {
  const maskedIdentifier = channel === 'email'
    ? `${identifier.slice(0, 1)}***@${identifier.split('@')[1]}`
    : `••••••${identifier.slice(-4)}`;
  res.setHeader('Cache-Control', 'no-store');
  return ApiResponse.success(res, {
    challengeId,
    channel,
    maskedIdentifier,
    expiresInSeconds: 300,
    resendAfterSeconds: 60,
  }, 'اگر حسابی با این شناسه وجود داشته باشد، کد بازیابی ارسال می‌شود.');
};

export const sendRecoveryChallenge = asyncHandler(async (req: Request, res: Response) => {
  const channel = req.body.channel as AuthChallengeChannel;
  if (channel !== 'email' && channel !== 'phone') throw ApiError.badRequest('روش بازیابی معتبر نیست.');
  if (typeof req.body.identifier !== 'string') throw ApiError.badRequest('شناسهٔ بازیابی معتبر نیست.');
  const identifier = channel === 'email'
    ? normalizedEmail(req.body.identifier)
    : canonicalPhone(req.body.identifier);
  if (channel === 'email' && (identifier.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier))) {
    throw ApiError.badRequest('ایمیل معتبر نیست.');
  }
  if (channel === 'phone' && !validIranianPhone(identifier)) throw ApiError.badRequest('شماره موبایل معتبر نیست.');

  // Email recovery proves control of the exact stored mailbox by delivering the code
  // there; phone recovery is limited to an already-verified number (never an alternate
  // unverified phone that could be attached to the account).
  const filter = channel === 'email'
    ? { email: identifier }
    : { phone: identifier, isPhoneVerified: true };
  const candidate = await User.findOne(filter).select('fullName isActive isBanned');
  const user = candidate?.isActive && !candidate.isBanned ? candidate : null;
  const cooldown = await AuthChallenge.findOne({
    identifier,
    purpose: 'recovery',
    createdAt: { $gt: new Date(Date.now() - 60_000) },
  }).sort({ createdAt: -1 });
  if (cooldown) throw ApiError.tooManyRequests('برای ارسال دوبارهٔ کد، ۶۰ ثانیه صبر کنید.');
  const hourlyMax = Math.max(1, Math.min(20, Number(process.env.AUTH_OTP_MAX_PER_HOUR) || 5));
  const sentThisHour = await AuthChallenge.countDocuments({
    identifier,
    purpose: 'recovery',
    createdAt: { $gt: new Date(Date.now() - 60 * 60_000) },
  });
  if (sentThisHour >= hourlyMax) throw ApiError.tooManyRequests('تعداد درخواست‌های بازیابی بیش از حد مجاز است.');

  await AuthChallenge.updateMany(
    { identifier, purpose: 'recovery', consumedAt: { $exists: false } },
    {
      $set: { expiresAt: new Date(0), continuationExpiresAt: new Date(0) },
      $unset: { continuationHash: 1, codeHash: 1, activeKey: 1 },
    },
  );
  const challengeId = crypto.randomUUID();
  const code = newOtp();
  let challenge;
  try {
    challenge = await AuthChallenge.create({
      _id: challengeId,
      identifier,
      channel,
      purpose: 'recovery',
      codeHash: codeDigest(challengeId, code).toString('hex'),
      expiresAt: new Date(Date.now() + 5 * 60_000),
      lastSentAt: new Date(),
      attempts: 0,
      ...(user ? { userId: user._id } : {}),
      activeKey: `recovery:${identifier}`,
    });
  } catch (error: any) {
    if (error?.code === 11000) throw ApiError.tooManyRequests('درخواست بازیابی در حال پردازش است؛ کمی بعد دوباره تلاش کنید.');
    throw error;
  }

  // Preserve the same status, shape, and message for unknown, disabled, and active accounts.
  // Unknown accounts receive a challenge record but no deliverable code.
  if (user) {
    try {
      if (channel === 'email') {
        await EmailService.sendEmail({
          to: identifier,
          subject: 'کد بازیابی رمز عبور همایون',
          html: otpEmailTemplate(user.fullName || 'کاربر همایون', code, 'reset', 5),
        });
      } else {
        await GhasedakSmsService.sendOtp(identifier, code);
      }
    } catch (error) {
      await AuthChallenge.updateOne(
        { _id: challengeId },
        { $set: { expiresAt: new Date(0) }, $unset: { codeHash: 1, activeKey: 1 } },
      );
      // Keep the public response generic to prevent account enumeration, but leave a
      // safe operational signal for delivery outages without logging the address or OTP.
      console.error('Recovery OTP delivery failed.', {
        channel,
        category: error instanceof SmsConfigurationError ? 'sms-not-configured' : 'provider-error',
      });
    }
  } else {
    await AuthChallenge.updateOne(
      { _id: challengeId },
      { $set: { expiresAt: new Date(0) }, $unset: { codeHash: 1, activeKey: 1 } },
    );
  }

  return recoveryResponse(res, challenge._id, channel, identifier);
});

export const verifyAuthChallenge = asyncHandler(async (req: Request, res: Response) => {
  const { challengeId } = req.body;
  const code = typeof req.body.code === 'string' ? asciiDigits(req.body.code) : '';
  if (typeof challengeId !== 'string' || !/^\d{6}$/.test(code))
    throw ApiError.badRequest('کد تأیید معتبر نیست.');
  const challenge = await AuthChallenge.findById(challengeId).select('+codeHash +continuationHash');
  if (
    !challenge ||
    challenge.consumedAt ||
    challenge.verifiedAt ||
    challenge.expiresAt <= new Date() ||
    challenge.attempts >= 5
  ) {
    throw ApiError.badRequest('کد تأیید نامعتبر یا منقضی شده است.');
  }
  const expected = Buffer.from(challenge.codeHash, 'hex');
  const actual = codeDigest(challengeId, String(code));
  const matches = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  if (!matches) {
    await AuthChallenge.updateOne(
      {
        _id: challengeId,
        verifiedAt: { $exists: false },
        consumedAt: { $exists: false },
        attempts: { $lt: 5 },
      },
      { $inc: { attempts: 1 } },
    );
    throw ApiError.badRequest('کد تأیید نامعتبر یا منقضی شده است.');
  }

  const issuedAt = Date.now();
  const continuationToken = jwt.sign(
    { purpose: 'auth-continuation', challengeId, nonce: crypto.randomBytes(16).toString('hex') },
    continuationSecret(),
    { expiresIn: '10m', issuer: 'homayoon-auth' },
  );
  const digest = identifierHash(continuationToken);
  const claimed = await AuthChallenge.findOneAndUpdate(
    {
      _id: challengeId,
      codeHash: challenge.codeHash,
      verifiedAt: { $exists: false },
      consumedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
      attempts: { $lt: 5 },
    },
    {
      $set: {
        verifiedAt: new Date(issuedAt),
        continuationHash: digest,
        continuationExpiresAt: new Date(issuedAt + 10 * 60_000),
      },
      $unset: { codeHash: 1 },
    },
    { new: true },
  );
  if (!claimed) throw ApiError.badRequest('کد تأیید نامعتبر یا قبلاً استفاده شده است.');

  if (claimed.userId && claimed.purpose !== 'recovery') {
    const update =
      claimed.channel === 'email' ? { isEmailVerified: true } : { isPhoneVerified: true };
    await User.updateOne({ _id: claimed.userId }, { $set: update });
  }
  return ApiResponse.success(
    res,
    {
      continuationToken,
      isNewAccount:
        claimed.purpose === 'registration' || (claimed.purpose === 'github' && !claimed.userId),
      needsProfile:
        claimed.purpose === 'registration' || (claimed.purpose === 'github' && !claimed.userId),
      needsPassword: claimed.purpose !== 'github' || !claimed.oauthLinked,
      isRecovery: claimed.purpose === 'recovery',
      channel: claimed.channel,
    },
    'کد تأیید شد.',
  );
});

const validateContinuation = async (token: unknown) => {
  if (typeof token !== 'string') throw ApiError.unauthorized('ادامهٔ احراز هویت معتبر نیست.');
  let claims: any;
  try {
    claims = jwt.verify(token, continuationSecret(), { issuer: 'homayoon-auth' });
  } catch {
    throw ApiError.unauthorized('ادامهٔ احراز هویت منقضی یا نامعتبر است.');
  }
  if (claims?.purpose !== 'auth-continuation' || typeof claims.challengeId !== 'string')
    throw ApiError.unauthorized();
  const challenge = await AuthChallenge.findById(claims.challengeId).select('+continuationHash');
  if (
    !challenge ||
    !challenge.verifiedAt ||
    challenge.consumedAt ||
    !challenge.continuationHash ||
    challenge.continuationExpiresAt! <= new Date() ||
    !crypto.timingSafeEqual(
      Buffer.from(challenge.continuationHash),
      Buffer.from(identifierHash(token)),
    )
  ) {
    throw ApiError.unauthorized('ادامهٔ احراز هویت منقضی یا قبلاً استفاده شده است.');
  }
  return challenge;
};


export const completeRecovery = asyncHandler(async (req: Request, res: Response) => {
  const challenge = await validateContinuation(req.body.continuationToken);
  if (challenge.purpose !== 'recovery' || !challenge.userId) {
    throw ApiError.badRequest('کد بازیابی معتبر یا قابل‌استفاده نیست.');
  }
  const { newPassword, confirmPassword } = req.body;
  if (typeof newPassword !== 'string' || newPassword !== confirmPassword ||
      !/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/.test(newPassword)) {
    throw ApiError.badRequest('رمز عبور باید با تکرار آن یکسان و حداقل ۸ نویسه با حروف بزرگ، کوچک و عدد باشد.');
  }

  const user = await User.findById(challenge.userId).select('isActive isBanned');
  if (!user || !user.isActive || user.isBanned) throw ApiError.badRequest('کد بازیابی معتبر یا قابل‌استفاده نیست.');
  const hashedPassword = await bcrypt.hash(newPassword, 12);
  const consumed = await AuthChallenge.findOneAndUpdate(
    {
      _id: challenge._id,
      purpose: 'recovery',
      continuationHash: identifierHash(req.body.continuationToken),
      verifiedAt: { $exists: true },
      consumedAt: { $exists: false },
      continuationExpiresAt: { $gt: new Date() },
    },
    { $set: { consumedAt: new Date() }, $unset: { activeKey: 1, continuationHash: 1 } },
    { new: true },
  );
  if (!consumed) throw ApiError.badRequest('کد بازیابی منقضی یا قبلاً استفاده شده است.');

  const updated = await User.findOneAndUpdate(
    { _id: user._id, isActive: true, isBanned: { $ne: true } },
    { $set: { password: hashedPassword, refreshTokens: [] } },
    { new: true },
  );
  if (!updated) throw ApiError.badRequest('کد بازیابی معتبر یا قابل‌استفاده نیست.');

  res.clearCookie('accessToken', { path: '/' });
  res.clearCookie('refreshToken', { path: '/' });
  return ApiResponse.success(res, null, 'رمز عبور با موفقیت تغییر کرد. لطفاً دوباره وارد شوید.');
});

export const completeAuth = asyncHandler(async (req: Request, res: Response) => {
  const challenge = await validateContinuation(req.body.continuationToken);
  if (!['login', 'registration', 'github'].includes(challenge.purpose)) {
    throw ApiError.badRequest('این کد برای تکمیل ورود یا ثبت‌نام قابل‌استفاده نیست.');
  }
  const { password, fullName, role } = req.body;
  const oauthTicket = challenge.oauthTicketId
    ? await OAuthTicket.findById(challenge.oauthTicketId)
    : null;
  if (
    challenge.oauthTicketId &&
    (!oauthTicket ||
      oauthTicket.consumedAt ||
      oauthTicket.createdAt.getTime() < Date.now() - 10 * 60_000)
  ) {
    throw ApiError.unauthorized('درخواست ورود با ارائه‌دهنده منقضی شده است.');
  }
  let user: any = challenge.userId
    ? await User.findById(challenge.userId).select('+password +refreshTokens')
    : null;
  let bootstrapAdminRaceLost = false;
  const creatingAccount =
    challenge.purpose === 'registration' || (challenge.purpose === 'github' && !challenge.userId);
  const requestedRegistrationEndpoint = req.path.endsWith('/registration/complete');
  if (requestedRegistrationEndpoint !== creatingAccount) {
    throw ApiError.badRequest('این مرحله برای مسیر احراز هویت دیگری صادر شده است.');
  }

  if (creatingAccount) {
    if (user) throw ApiError.conflict('این حساب پیش‌تر ایجاد شده است.');
    if (typeof fullName !== 'string' || fullName.trim().length < 3 || fullName.trim().length > 100)
      throw ApiError.badRequest('نام کامل معتبر نیست.');
    if (role !== UserRole.STUDENT && role !== UserRole.INSTRUCTOR && role !== UserRole.ADMIN)
      throw ApiError.badRequest('نقش انتخاب‌شده معتبر نیست.');
    if (typeof password !== 'string' || !/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/.test(password)) {
      throw ApiError.badRequest('رمز عبور باید حداقل ۸ نویسه و شامل حروف بزرگ، کوچک و عدد باشد.');
    }
    const email =
      challenge.channel === 'email'
        ? challenge.identifier
        : `mobile_${challenge.identifier}@mobile.homayoon.invalid`;
    const phone = challenge.channel === 'phone' ? challenge.identifier : undefined;
    const already = await User.findOne(challenge.channel === 'email' ? { email } : { phone });
    if (already) throw ApiError.conflict('این شناسه قبلاً به حساب دیگری متصل است.');

    // Restore the legacy first-account bootstrap behavior without trusting the
    // client role or allowing two simultaneous signups to claim admin. The unique
    // partial index on isInitialAdmin makes the first successful insert the winner.
    const isInitialAdminCandidate = (await User.countDocuments({ isActive: true })) === 0;
    if (role === UserRole.ADMIN && !isInitialAdminCandidate) {
      throw ApiError.forbidden('نقش مدیر فقط برای ساخت اولین حساب فعال در سامانه امکان‌پذیر است.');
    }
    const accountData = {
      fullName: fullName.trim(),
      email,
      ...(phone ? { phone } : {}),
      password,
      ...(oauthTicket?.provider === 'github' ? { githubId: oauthTicket.providerId } : {}),
      ...(oauthTicket?.provider === 'google' ? { googleId: oauthTicket.providerId } : {}),
      ...(oauthTicket?.avatar ? { avatar: oauthTicket.avatar } : {}),
      role: isInitialAdminCandidate ? UserRole.ADMIN : UserRole.STUDENT,
      isInitialAdmin: isInitialAdminCandidate,
      isEmailVerified: challenge.channel === 'email',
      isPhoneVerified: challenge.channel === 'phone',
      isActive: true,
      isProfileComplete: true,
      requestedRole:
        !isInitialAdminCandidate && role === UserRole.INSTRUCTOR ? UserRole.INSTRUCTOR : undefined,
      studentProfile: { completedCourses: 0, totalLearningTime: 0 },
      refreshTokens: [],
    };
    try {
      user = await User.create(accountData);
    } catch (error: any) {
      const duplicateFields = Object.keys(error?.keyPattern || error?.keyValue || {});
      if (!isInitialAdminCandidate || error?.code !== 11000 || !duplicateFields.includes('isInitialAdmin')) {
        throw error;
      }
      // A concurrent verified signup won the one-time bootstrap slot. Preserve this
      // signup as a student instead of granting a second administrator.
      bootstrapAdminRaceLost = true;
      user = await User.create({ ...accountData, role: UserRole.STUDENT, isInitialAdmin: false });
    }
  } else {
    if (!user || !user.isActive || user.isBanned)
      throw ApiError.unauthorized('اطلاعات ورود معتبر نیست.');
    if (!(challenge.purpose === 'github' && challenge.oauthLinked)) {
      if (
        typeof password !== 'string' ||
        !user.password ||
        !(await bcrypt.compare(password, user.password))
      ) {
        throw ApiError.unauthorized('رمز عبور اشتباه است.');
      }
    }
    if (challenge.channel === 'email' && !user.isEmailVerified)
      throw ApiError.forbidden('ایمیل باید تأیید شود.');
    if (challenge.channel === 'phone' && !user.isPhoneVerified)
      throw ApiError.forbidden('شماره موبایل باید تأیید شود.');
    if (challenge.purpose === 'github' && oauthTicket && !challenge.oauthLinked) {
      const field = oauthTicket.provider === 'github' ? 'githubId' : 'googleId';
      const alreadyLinked = await User.findOne({
        [field]: oauthTicket.providerId,
        _id: { $ne: user._id },
      });
      if (alreadyLinked) throw ApiError.conflict('این هویت از قبل به حساب دیگری متصل است.');
      (user as any)[field] = oauthTicket.providerId;
      if (!user.avatar && oauthTicket.avatar) user.avatar = oauthTicket.avatar;
      await user.save();
    }
  }

  const consumed = await AuthChallenge.findOneAndUpdate(
    {
      _id: challenge._id,
      continuationHash: identifierHash(req.body.continuationToken),
      consumedAt: { $exists: false },
      verifiedAt: { $exists: true },
    },
    { $set: { consumedAt: new Date() }, $unset: { activeKey: 1 } },
    { new: true },
  );
  if (!consumed) throw ApiError.unauthorized('این مرحله از احراز هویت قبلاً استفاده شده است.');
  if (oauthTicket) {
    const claimedTicket = await OAuthTicket.findOneAndUpdate(
      { _id: oauthTicket._id, consumedAt: { $exists: false } },
      { $set: { consumedAt: new Date() } },
      { new: true },
    );
    if (!claimedTicket)
      throw ApiError.unauthorized('درخواست ورود با ارائه‌دهنده قبلاً استفاده شده است.');
  }

  if (!user) throw ApiError.unauthorized();
  user = await User.findById(user._id).select('+refreshTokens');
  if (!user) throw ApiError.unauthorized();
  const tokens = generateTokenPair({
    id: user._id.toString(),
    email: user.email,
    role: user.role,
  } as any);
  user.refreshTokens = Array.isArray(user.refreshTokens)
    ? [...user.refreshTokens.slice(-4), tokens.refreshToken]
    : [tokens.refreshToken];
  user.lastLogin = new Date();
  user.lastLoginIP = req.ip;
  await user.save();
  res.cookie('accessToken', tokens.accessToken, cookieOptions(15 * 60_000));
  res.cookie('refreshToken', tokens.refreshToken, cookieOptions(7 * 24 * 60 * 60_000));
  const requestedRole =
    user.requestedRole === UserRole.INSTRUCTOR ? UserRole.INSTRUCTOR : undefined;
  const ticketReturnUrl = oauthTicket?.returnUrl;
  const safeReturnUrl =
    typeof ticketReturnUrl === 'string' &&
    ticketReturnUrl.startsWith('/') &&
    !ticketReturnUrl.startsWith('//') &&
    !ticketReturnUrl.startsWith('/auth')
      ? ticketReturnUrl
      : '/';
  const { refreshToken: _refreshToken, ...publicTokens } = tokens;
  return ApiResponse.success(
    res,
    {
      user: sanitizeUser(user),
      ...publicTokens,
      requestedRole,
      redirectTo: requestedRole ? '/instructor-application' : safeReturnUrl,
    },
    creatingAccount
      ? user.role === UserRole.ADMIN && !bootstrapAdminRaceLost
        ? 'حساب مدیر ارشد اولیه با موفقیت ساخته شد.'
        : user.requestedRole === UserRole.INSTRUCTOR
          ? 'حساب ساخته شد؛ برای فعال‌شدن دسترسی مدرس، درخواست همکاری را تکمیل کنید.'
          : 'حساب کاربری با موفقیت ساخته شد.'
      : 'ورود با موفقیت انجام شد.',
  );
});
