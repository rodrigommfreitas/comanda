import { randomUUID } from 'node:crypto';
import mongoose, { Schema } from 'mongoose';

/**
 * Users and sessions are NOT tenant data: a person exists on their own and may have
 * roles in several organizations and stores. That is why they have no organizationId.
 */
const userSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    email: { type: String, required: true },
    name: { type: String, required: true },
    // It only exists here, at the storage boundary. No TypeBox schema knows it.
    passwordHash: { type: String, required: true },
  },
  { timestamps: true, versionKey: false },
);
userSchema.index({ email: 1 }, { unique: true });

const sessionSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    // SHA-256 of the cookie token. The plain token is never stored.
    tokenHash: { type: String, required: true },
    userId: { type: String, required: true },
    userAgent: { type: String },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);
// Every request looks the session up by its hash.
sessionSchema.index({ tokenHash: 1 }, { unique: true });
// "Log out on every device" and cutting the sessions of a removed member.
sessionSchema.index({ userId: 1 });
// TTL: MongoDB deletes the session when expiresAt passes (up to ~60 s late, so reads
// also filter by expiresAt).
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/**
 * Password reset requests. Like invites: the token goes in the email link, and only its
 * SHA-256 stays here. Single use (`usedAt`) and a short deadline (`expiresAt`, with TTL).
 */
const passwordResetSchema = new Schema(
  {
    _id: { type: String, default: () => randomUUID() },
    tokenHash: { type: String, required: true },
    userId: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);
// The link looks the request up by the token hash.
passwordResetSchema.index({ tokenHash: 1 }, { unique: true });
// A new request deletes the same person's earlier unused ones.
passwordResetSchema.index({ userId: 1 });
// MongoDB deletes them after the deadline (reads also filter by expiresAt).
passwordResetSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const UserModel = mongoose.model('User', userSchema);
export const SessionModel = mongoose.model('Session', sessionSchema);
export const PasswordResetModel = mongoose.model(
  'PasswordReset',
  passwordResetSchema,
  'passwordResets',
);
