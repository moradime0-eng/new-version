import mongoose, { Schema, Model } from 'mongoose';

export interface IOAuthTicket {
  _id: string;
  provider: 'github' | 'google';
  providerId: string;
  userId?: mongoose.Types.ObjectId;
  displayName: string;
  avatar?: string;
  returnUrl?: string;
  createdAt: Date;
  consumedAt?: Date;
}
const schema = new Schema<IOAuthTicket>(
  {
    _id: { type: String, required: true },
    provider: { type: String, enum: ['github', 'google'], required: true },
    providerId: { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    displayName: { type: String, required: true },
    avatar: String,
    returnUrl: String,
    createdAt: { type: Date, default: Date.now },
    consumedAt: Date,
  },
  { versionKey: false },
);
schema.index({ createdAt: 1 }, { expireAfterSeconds: 600 });
schema.index({ provider: 1, providerId: 1, createdAt: -1 });
const OAuthTicket: Model<IOAuthTicket> =
  mongoose.models.OAuthTicket || mongoose.model<IOAuthTicket>('OAuthTicket', schema);
export default OAuthTicket;
