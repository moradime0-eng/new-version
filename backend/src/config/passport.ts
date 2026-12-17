import passport from 'passport';
import crypto from 'crypto';
import { Strategy as JwtStrategy, ExtractJwt, StrategyOptions } from 'passport-jwt';
import { Strategy as GoogleStrategy } from 'passport-google-oauth20';
import { Strategy as GitHubStrategy } from 'passport-github2';
import { Strategy as LocalStrategy } from 'passport-local';
import User from '../models/User';
import Membership from '../models/Membership';
import Cart from '../models/Cart';
import Wishlist from '../models/Wishlist';
import Tenant from '../models/Tenant'; // 🆕 ایمپورت مدل Tenant

const jwtOptions: StrategyOptions = {
  jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
  secretOrKey: process.env.JWT_ACCESS_SECRET!,
};

passport.use(
  new JwtStrategy(jwtOptions, async (payload, done) => {
    try {
      const user = await User.findById(payload.id).select('-password');
      if (user) return done(null, user);
      return done(null, false);
    } catch (error) {
      return done(error, false);
    }
  }),
);

passport.use(
  new LocalStrategy(
    { usernameField: 'email', passwordField: 'password' },
    async (email, password, done) => {
      try {
        const user = await User.findOne({ email }).select('+password');
        if (!user) return done(null, false, { message: 'Invalid credentials' });

        const isMatch = await user.comparePassword(password);
        if (!isMatch) return done(null, false, { message: 'Invalid credentials' });

        return done(null, user);
      } catch (error) {
        return done(error);
      }
    },
  ),
);

// OAuth providers return an identity descriptor only. No account is created or linked
// here: verified Homayoon OTP (and an existing password when linking) is required first.
if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
  passport.use(new GoogleStrategy({
    clientID: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    callbackURL: process.env.GOOGLE_CALLBACK_URL!,
    passReqToCallback: true,
  }, async (_req: any, _accessToken: string, _refreshToken: string, profile: any, done: any) => {
    try {
      const existing = await User.findOne({ googleId: profile.id }).select('_id');
      return done(null, {
        authProvider: 'google', providerId: profile.id,
        displayName: profile.displayName || profile.name?.givenName || 'کاربر همایون',
        avatar: profile.photos?.[0]?.value,
        existingUserId: existing?._id?.toString(),
      });
    } catch (error) { return done(error); }
  }));
}

if (process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET) {
  passport.use(new GitHubStrategy({
    clientID: process.env.GITHUB_CLIENT_ID,
    clientSecret: process.env.GITHUB_CLIENT_SECRET,
    callbackURL: process.env.GITHUB_CALLBACK_URL!,
    passReqToCallback: true,
  }, async (_req: any, _accessToken: string, _refreshToken: string, profile: any, done: any) => {
    try {
      const existing = await User.findOne({ githubId: profile.id }).select('_id');
      return done(null, {
        authProvider: 'github', providerId: profile.id,
        displayName: profile.displayName || profile.username || 'کاربر همایون',
        avatar: profile.photos?.[0]?.value,
        existingUserId: existing?._id?.toString(),
      });
    } catch (error) { return done(error); }
  }));
}

export default passport;
