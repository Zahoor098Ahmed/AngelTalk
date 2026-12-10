import { Schema, model } from "mongoose";

/** One record per account: the emailed 6-digit reset code (only its hash) and how often it was asked for. */
export interface IPasswordReset {
  _id: string; // user id
  codeHash: string;
  codeExpiresAt: Date;
  attempts: number;
  sentCount: number;
  lastSentAt: Date;
  windowEndsAt: Date;
}

const PasswordResetSchema = new Schema<IPasswordReset>(
  {
    _id: { type: String, required: true },
    codeHash: { type: String, required: true },
    codeExpiresAt: { type: Date, required: true },
    attempts: { type: Number, default: 0 },
    sentCount: { type: Number, default: 1 },
    lastSentAt: { type: Date, required: true },
    windowEndsAt: { type: Date, required: true, expires: 0 }, // MongoDB removes it by itself
  },
  { versionKey: false }
);

export const PasswordReset = model<IPasswordReset>("PasswordReset", PasswordResetSchema);
