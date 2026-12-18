import './setup';
import request from 'supertest';
import crypto from 'crypto';
import express, { Application, NextFunction, Request, Response } from 'express';
import cookieParser from 'cookie-parser';
import User from '../models/User';
import AuthChallenge from '../models/AuthChallenge';
import OAuthTicket from '../models/OAuthTicket';
import EmailService from '../config/email';
import GhasedakSmsService from '../services/ghasedakSms.service';

let app: Application;
const API = '/api/v1/auth';
const ORIGIN = 'http://localhost:4200';
const emailOtpFromMock = (mock: jest.SpyInstance): string => {
  const html = mock.mock.calls[mock.mock.calls.length - 1]?.[0]?.html || '';
  const match = String(html).match(/class="otp-code otp-digits"[^>]*>\s*(\d{6})/);
  if (!match) throw new Error('Email OTP was not captured by the test transport.');
  return match[1];
};

beforeAll(() => {
  process.env.CLIENT_URL = ORIGIN;
  process.env.NODE_ENV = 'test';
  process.env.JWT_ACCESS_SECRET = 'integration-test-access-secret-0123456789';
  process.env.JWT_REFRESH_SECRET = 'integration-test-refresh-secret-0123456789';
  const authRoutes = require('../routes/authRoutes').default;
  app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use('/api/v1/auth', authRoutes);
  app.use((error: any, _req: Request, res: Response, _next: NextFunction) => {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  });
});

describe('authentication compatibility and recovery integration', () => {
  it('keeps password login, refresh rotation, and logout invalidation compatible', async () => {
    await User.create({
      fullName: 'Legacy Login User',
      email: 'login@example.test',
      password: 'OldPassword9',
      isEmailVerified: true,
    });
    const sendEmail = jest.spyOn(EmailService, 'sendEmail').mockResolvedValue(undefined as any);
    const agent = request.agent(app);
    const sent = await agent.post(`${API}/challenges/send`).send({ channel: 'email', identifier: 'login@example.test' });
    expect(sent.status).toBe(200);
    const verified = await agent.post(`${API}/challenges/verify`)
      .send({ challengeId: sent.body.data.challengeId, code: emailOtpFromMock(sendEmail) });
    expect(verified.status).toBe(200);
    const loggedIn = await agent.post(`${API}/login/complete`).set('Origin', ORIGIN)
      .send({ continuationToken: verified.body.data.continuationToken, password: 'OldPassword9' });
    expect(loggedIn.status).toBe(200);
    expect(loggedIn.headers['set-cookie']).toEqual(expect.arrayContaining([
      expect.stringContaining('accessToken='), expect.stringContaining('refreshToken='),
    ]));

    const refreshed = await agent.post(`${API}/refresh-token`).set('Origin', ORIGIN).send({});
    expect(refreshed.status).toBe(200);
    const loggedOut = await agent.post(`${API}/logout`).set('Origin', ORIGIN).send({});
    expect(loggedOut.status).toBe(200);
    const replayedRefresh = await agent.post(`${API}/refresh-token`).set('Origin', ORIGIN).send({});
    expect(replayedRefresh.status).toBe(401);
  });

  it('grants admin only to the first verified account and rejects later privilege escalation', async () => {
    const sendEmail = jest.spyOn(EmailService, 'sendEmail').mockResolvedValue(undefined as any);
    const firstSent = await request(app).post(`${API}/challenges/send`)
      .send({ channel: 'email', identifier: 'first-user@example.test' });
    const firstVerified = await request(app).post(`${API}/challenges/verify`)
      .send({ challengeId: firstSent.body.data.challengeId, code: emailOtpFromMock(sendEmail) });
    const firstCreated = await request(app).post(`${API}/registration/complete`).set('Origin', ORIGIN)
      .send({
        continuationToken: firstVerified.body.data.continuationToken,
        fullName: 'First User',
        password: 'FirstPassword9',
        role: 'instructor',
      });
    expect(firstCreated.status).toBe(201);
    const firstUser = await User.findOne({ email: 'first-user@example.test' });
    expect(firstUser?.role).toBe('admin');
    expect(firstUser?.requestedRole).toBeUndefined();

    const secondSent = await request(app).post(`${API}/challenges/send`)
      .send({ channel: 'email', identifier: 'second-user@example.test' });
    const secondVerified = await request(app).post(`${API}/challenges/verify`)
      .send({ challengeId: secondSent.body.data.challengeId, code: emailOtpFromMock(sendEmail) });
    const escalation = await request(app).post(`${API}/registration/complete`).set('Origin', ORIGIN)
      .send({
        continuationToken: secondVerified.body.data.continuationToken,
        fullName: 'Second User',
        password: 'SecondPassword9',
        role: 'admin',
      });
    expect(escalation.status).toBe(403);

    const created = await request(app).post(`${API}/registration/complete`).set('Origin', ORIGIN)
      .send({
        continuationToken: secondVerified.body.data.continuationToken,
        fullName: 'Second User',
        password: 'SecondPassword9',
        role: 'student',
      });
    expect(created.status).toBe(201);
    const user = await User.findOne({ email: 'second-user@example.test' });
    expect(user?.role).toBe('student');
    expect(user?.isEmailVerified).toBe(true);
  });

  it('arbitrates simultaneous first registrations so only one account becomes admin', async () => {
    const sendEmail = jest.spyOn(EmailService, 'sendEmail').mockResolvedValue(undefined as any);
    const firstSent = await request(app).post(`${API}/challenges/send`)
      .send({ channel: 'email', identifier: 'concurrent-a@example.test' });
    const firstCode = emailOtpFromMock(sendEmail);
    const secondSent = await request(app).post(`${API}/challenges/send`)
      .send({ channel: 'email', identifier: 'concurrent-b@example.test' });
    const secondCode = emailOtpFromMock(sendEmail);
    const [firstVerified, secondVerified] = await Promise.all([
      request(app).post(`${API}/challenges/verify`)
        .send({ challengeId: firstSent.body.data.challengeId, code: firstCode }),
      request(app).post(`${API}/challenges/verify`)
        .send({ challengeId: secondSent.body.data.challengeId, code: secondCode }),
    ]);
    const completions = await Promise.all([
      request(app).post(`${API}/registration/complete`).set('Origin', ORIGIN).send({
        continuationToken: firstVerified.body.data.continuationToken,
        fullName: 'Concurrent A', password: 'ConcurrentPassword9', role: 'student',
      }),
      request(app).post(`${API}/registration/complete`).set('Origin', ORIGIN).send({
        continuationToken: secondVerified.body.data.continuationToken,
        fullName: 'Concurrent B', password: 'ConcurrentPassword9', role: 'student',
      }),
    ]);
    expect(completions.map((response) => response.status)).toEqual([201, 201]);
    expect(await User.countDocuments({ role: 'admin' })).toBe(1);
    expect(await User.countDocuments({ isInitialAdmin: true })).toBe(1);
  });

  it('preserves the generic recovery response and resets an email account using one-time OTP', async () => {
    await User.create({
      fullName: 'Legacy User',
      email: 'legacy@example.test',
      password: 'OldPassword9',
      isEmailVerified: false,
      refreshTokens: ['previous-refresh-token'],
    });
    const sendEmail = jest.spyOn(EmailService, 'sendEmail').mockResolvedValue(undefined as any);

    const existing = await request(app).post(`${API}/recovery/challenges/send`)
      .set('Origin', ORIGIN).send({ channel: 'email', identifier: 'legacy@example.test' });
    const unknown = await request(app).post(`${API}/recovery/challenges/send`)
      .set('Origin', ORIGIN).send({ channel: 'email', identifier: 'absent@example.test' });
    expect(existing.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(existing.body.message).toBe(unknown.body.message);
    expect(Object.keys(existing.body.data).sort()).toEqual(Object.keys(unknown.body.data).sort());

    const verified = await request(app).post(`${API}/recovery/challenges/verify`)
      .set('Origin', ORIGIN)
      .send({ challengeId: existing.body.data.challengeId, code: emailOtpFromMock(sendEmail) });
    expect(verified.status).toBe(200);
    expect(verified.body.data.isRecovery).toBe(true);

    const changed = await request(app).post(`${API}/recovery/complete`)
      .set('Origin', ORIGIN)
      .send({ continuationToken: verified.body.data.continuationToken, newPassword: 'NewPassword9', confirmPassword: 'NewPassword9' });
    expect(changed.status).toBe(200);
    const user = await User.findOne({ email: 'legacy@example.test' }).select('+password +refreshTokens');
    expect(await user!.comparePassword('NewPassword9')).toBe(true);
    expect(user!.refreshTokens).toHaveLength(0);
    await expect(request(app).post(`${API}/recovery/complete`).set('Origin', ORIGIN)
      .send({ continuationToken: verified.body.data.continuationToken, newPassword: 'AnotherPassword9', confirmPassword: 'AnotherPassword9' }))
      .resolves.toHaveProperty('status', 401);
  });

  it('allows phone recovery only for the stored verified phone and caps attempts per OTP', async () => {
    await User.create({
      fullName: 'Phone User',
      email: 'phone-user@example.test',
      phone: '09123456789',
      password: 'OldPassword9',
      isPhoneVerified: true,
    });
    const sendSms = jest.spyOn(GhasedakSmsService, 'sendOtp').mockResolvedValue(undefined);
    const response = await request(app).post(`${API}/recovery/challenges/send`)
      .set('Origin', ORIGIN).send({ channel: 'phone', identifier: '+989123456789' });
    expect(response.status).toBe(200);
    expect(sendSms).toHaveBeenCalledWith('09123456789', expect.stringMatching(/^\d{6}$/));

    const challengeId = response.body.data.challengeId;
    const validCode = sendSms.mock.calls[0][1] as string;
    const wrongCode = validCode === '000000' ? '000001' : '000000';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const failed = await request(app).post(`${API}/recovery/challenges/verify`)
        .set('Origin', ORIGIN).send({ challengeId, code: wrongCode });
      expect(failed.status).toBe(400);
    }
    const challenge = await AuthChallenge.findById(challengeId);
    expect(challenge?.attempts).toBe(5);
    const exhausted = await request(app).post(`${API}/recovery/challenges/verify`)
      .set('Origin', ORIGIN).send({ challengeId, code: validCode });
    expect(exhausted.status).toBe(400);
  });

  it('refuses a linked OAuth challenge using a different verified contact', async () => {
    const linked = await User.create({
      fullName: 'Linked User',
      email: 'linked@example.test',
      phone: '09123456789',
      password: 'OldPassword9',
      isEmailVerified: true,
      isPhoneVerified: true,
      githubId: 'github-linked-user',
    });
    const ticketId = crypto.randomBytes(32).toString('hex');
    await OAuthTicket.create({
      _id: crypto.createHash('sha256').update(ticketId).digest('hex'),
      provider: 'github',
      providerId: 'github-linked-user',
      userId: linked._id,
      displayName: 'Linked User',
      createdAt: new Date(),
    });

    const rejected = await request(app).post(`${API}/challenges/send`)
      .send({ channel: 'email', identifier: 'attacker@example.test', oauthTicket: ticketId });
    expect(rejected.status).toBe(403);

    const sendEmail = jest.spyOn(EmailService, 'sendEmail').mockResolvedValue(undefined as any);
    const accepted = await request(app).post(`${API}/challenges/send`)
      .send({ channel: 'email', identifier: 'linked@example.test', oauthTicket: ticketId });
    expect(accepted.status).toBe(200);
    expect(sendEmail).toHaveBeenCalled();
  });
});
