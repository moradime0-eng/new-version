import mongoose, { Schema, Model } from 'mongoose';

export type AuthChallengeChannel = 'email' | 'phone';
export type AuthChallengePurpose = 'login' | 'registration' | 'github' | 'recovery';

export interface IAuthChallenge {
  _id: string;
  identifier: string;
  channel: AuthChallengeChannel;
  purpose: AuthChallengePurpose;
  codeHash: string;
  expiresAt: Date;
  lastSentAt: Date;
  attempts: number;
  verifiedAt?: Date;
  continuationHash?: string;
  continuationExpiresAt?: Date;
  consumedAt?: Date;
  userId?: mongoose.Types.ObjectId;
  oauthTicketId?: string;
  oauthLinked?: boolean;
  activeKey?: string;
  createdAt: Date;
}

const schema = new Schema<IAuthChallenge>(
  {
    _id: { type: String, required: true },
    identifier: { type: String, required: true },
    channel: { type: String, enum: ['email', 'phone'], required: true },
    purpose: { type: String, enum: ['login', 'registration', 'github', 'recovery'], required: true },
    codeHash: { type: String, required: true, select: false },
    expiresAt: { type: Date, required: true },
    lastSentAt: { type: Date, required: true },
    attempts: { type: Number, default: 0 },
    verifiedAt: Date,
    continuationHash: { type: String, select: false },
    continuationExpiresAt: Date,
    consumedAt: Date,
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    oauthTicketId: String,
    oauthLinked: { type: Boolean, default: false },
    activeKey: { type: String, select: false },
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false },
);

schema.index({ createdAt: 1 }, { expireAfterSeconds: 3600 });
schema.index({ identifier: 1, purpose: 1, createdAt: -1 });
schema.index({ activeKey: 1 }, { unique: true, sparse: true });
schema.index({ expiresAt: 1 });

const AuthChallenge: Model<IAuthChallenge> =
  mongoose.models.AuthChallenge || mongoose.model<IAuthChallenge>('AuthChallenge', schema);
export default AuthChallenge;
