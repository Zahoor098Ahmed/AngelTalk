import crypto from "crypto";
import bcrypt from "bcryptjs";
import speakeasy from "speakeasy";
import qrcode from "qrcode";
import { v4 as uuidv4 } from "uuid";
import { User, IUser } from "../../models/User";
import { RefreshToken } from "../../models/RefreshToken";
import { Device } from "../../models/Device";
import { AuditLog } from "../../models/AuditLog";
import { PasswordReset } from "../../models/PasswordReset";
import { isMailConfigured, sendMail } from "../../common/mailer";
import { logger } from "../../common/logger";
import { env } from "../../config/env";
import { Child } from "../../models/Child";
import { FaceEmbedding } from "../../models/FaceEmbedding";
import { TokenService } from "./token.service";
import { forgetCachedAccount } from "../../middleware/auth";
import {
  AppError,
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  PinLockedError,
  UnauthorizedError,
  MfaRequiredError,
} from "../../common/errors";
import { AuthenticatedUser, UserRole } from "../../common/types";

const RESET_CODE_MS = 15 * 60 * 1000;
const RESET_RESEND_MS = 60 * 1000;
const RESET_MAX_PER_HOUR = 5;
const RESET_MAX_ATTEMPTS = 5;

function resetEmail(code: string, language?: string): { subject: string; text: string; html: string } {
  const ar = !!language?.startsWith("ar");
  const c = ar
    ? { subject: "رمز إعادة تعيين كلمة المرور - Angel Talk", intro: "استخدم هذا الرمز لتعيين كلمة مرور جديدة في Angel Talk:", note: "الرمز صالح لمدة ١٥ دقيقة. إذا لم تطلب ذلك، فتجاهل هذه الرسالة وستبقى كلمة مرورك كما هي." }
    : { subject: "Your Angel Talk password reset code", intro: "Use this code to set a new password in Angel Talk:", note: "The code works for 15 minutes. If you did not ask for it, ignore this email and your password stays the same." };
  return {
    subject: c.subject,
    text: `${c.intro}\n\n${code}\n\n${c.note}`,
    html: `<div dir="${ar ? "rtl" : "ltr"}" style="font-family:Arial,sans-serif;max-width:460px;margin:auto;padding:24px;color:#2b2a26"><h2 style="color:#2d5f4f;margin:0 0 16px">Angel Talk</h2><p>${c.intro}</p><p dir="ltr" style="font-size:34px;font-weight:bold;letter-spacing:8px;text-align:center;background:#eef6f2;border-radius:12px;padding:16px;margin:20px 0">${code}</p><p style="color:#6f6a5e;font-size:14px">${c.note}</p></div>`,
  };
}

export class AuthService {
  public static async register(data: {
    email: string;
    password: string;
    fullName: string;
    role?: UserRole;
    phoneNumber?: string;
    pin?: string;
    country?: string;
    childLimit?: number;
    termsAccepted?: boolean;
  }): Promise<{ user: Partial<IUser>; accessToken: string; refreshToken: string }> {
    if (data.role === "admin" || data.role === "superadmin") {
      throw new ForbiddenError("Cannot register as administrative user");
    }

    const existing = await User.findOne({ email: data.email });
    if (existing) {
      throw new ConflictError("An account with this email already exists");
    }

    const passwordHash = await bcrypt.hash(data.password, 12);
    let pinHash: string | undefined;
    if (data.pin) {
      pinHash = await bcrypt.hash(data.pin, 10);
    }

    const user = await User.create({
      _id: uuidv4(),
      email: data.email,
      passwordHash,
      fullName: data.fullName,
      role: data.role || "parent",
      phoneNumber: data.phoneNumber,
      pinHash,
      status: "active",
      tokenVersion: 1,
      country: data.country,
      childLimit: data.childLimit,
      termsAcceptedAt: data.termsAccepted ? new Date() : undefined,
    });

    const authUser: AuthenticatedUser = {
      id: user._id,
      email: user.email,
      role: user.role,
      tokenVersion: user.tokenVersion,
    };

    const accessToken = TokenService.generateAccessToken(authUser);
    const refreshToken = TokenService.generateRefreshToken(user._id, user.tokenVersion);
    const tokenHash = TokenService.hashToken(refreshToken);

    await RefreshToken.create({
      userId: user._id,
      tokenHash,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });

    await AuditLog.create({
      actorId: user._id,
      action: "user.register",
      targetType: "user",
      targetId: user._id,
      meta: { email: user.email, role: user.role },
    });

    return {
      user: {
        _id: user._id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        hasPin: !!pinHash,
        country: user.country,
        childLimit: user.childLimit,
      } as Partial<IUser>,
      accessToken,
      refreshToken,
    };
  }

  public static async login(
    data: {
      email: string;
      password: string;
      deviceId?: string;
      deviceName?: string;
      platform?: "ios" | "android" | "web";
      mfaCode?: string;
    },
    ip?: string,
    userAgent?: string
  ): Promise<{ user: Partial<IUser>; accessToken: string; refreshToken: string }> {
    const emailCandidate = data.email.includes("@") ? data.email : `${data.email}@angeltalk.sa`;
    const user = await User.findOne({
      $or: [{ email: data.email }, { email: emailCandidate }],
    }).select("+passwordHash +pinHash +mfaSecret");
    if (!user) {
      throw new UnauthorizedError("Invalid email or password");
    }

    if (user.status === "suspended") {
      throw new ForbiddenError("Your account has been suspended. Please contact support.");
    }

    const isMatch = await bcrypt.compare(data.password, user.passwordHash);
    if (!isMatch) {
      throw new UnauthorizedError("Invalid email or password");
    }

    // MFA Check (mandatory for admin/superadmin, optional for parent)
    const requiresMfa = user.mfaEnabled || user.role === "admin" || user.role === "superadmin";
    if (requiresMfa) {
      if (!user.mfaSecret) {
        // First-time admin login requiring setup
        if (user.role === "admin" || user.role === "superadmin") {
          // Allowed only if setup token is handled
        }
      } else {
        if (!data.mfaCode) {
          throw new MfaRequiredError(user._id, "Two-factor authentication code is required");
        }
        const isValidMfa = speakeasy.totp.verify({
          secret: user.mfaSecret,
          encoding: "base32",
          token: data.mfaCode,
          window: 1,
        });
        if (!isValidMfa) {
          throw new UnauthorizedError("Invalid two-factor authentication code");
        }
      }
    }

    // Handle Device Registry
    if (data.deviceId) {
      const existingDevice = await Device.findOne({ userId: user._id, deviceId: data.deviceId });
      if (existingDevice && existingDevice.revokedAt) {
        throw new ForbiddenError("This device has been revoked. Please re-authenticate on an approved device.");
      }
      await Device.findOneAndUpdate(
        { userId: user._id, deviceId: data.deviceId },
        {
          deviceName: data.deviceName || "Mobile Device",
          platform: data.platform || "web",
          lastActiveAt: new Date(),
          revokedAt: null,
        },
        { upsert: true, new: true }
      );
    }

    user.lastLoginAt = new Date();
    await user.save();

    const authUser: AuthenticatedUser = {
      id: user._id,
      email: user.email,
      role: user.role,
      tokenVersion: user.tokenVersion,
      deviceId: data.deviceId,
    };

    const accessToken = TokenService.generateAccessToken(authUser);
    const refreshToken = TokenService.generateRefreshToken(user._id, user.tokenVersion);
    const tokenHash = TokenService.hashToken(refreshToken);

    await RefreshToken.create({
      userId: user._id,
      tokenHash,
      userAgent,
      ip,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });

    await AuditLog.create({
      actorId: user._id,
      action: "user.login",
      targetType: "user",
      targetId: user._id,
      ip,
      meta: { deviceId: data.deviceId, platform: data.platform },
    });

    return {
      user: {
        _id: user._id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        hasPin: !!user.pinHash,
        mfaEnabled: user.mfaEnabled,
        country: user.country,
        childLimit: user.childLimit,
      } as Partial<IUser>,
      accessToken,
      refreshToken,
    };
  }

  public static async refresh(
    rawToken: string,
    deviceId?: string,
    ip?: string,
    userAgent?: string
  ): Promise<{ accessToken: string; refreshToken: string }> {
    let decoded: { id: string; tokenVersion: number };
    try {
      decoded = TokenService.verifyRefreshToken(rawToken);
    } catch {
      throw new UnauthorizedError("Invalid or expired refresh token");
    }

    const tokenHash = TokenService.hashToken(rawToken);
    const storedToken = await RefreshToken.findOne({ tokenHash });

    // REUSE DETECTION: If token was already revoked, someone is replaying a stolen token!
    if (storedToken && storedToken.revokedAt) {
      await User.updateOne({ _id: decoded.id }, { $inc: { tokenVersion: 1 } });
      await RefreshToken.updateMany({ userId: decoded.id }, { revokedAt: new Date() });
      await AuditLog.create({
        actorId: decoded.id,
        action: "user.sessions_revoked",
        targetType: "user",
        targetId: decoded.id,
        meta: { reason: "RefreshToken reuse detected" },
      });
      throw new UnauthorizedError("Security alert: Revoked refresh token reused. All sessions terminated.");
    }

    if (!storedToken) {
      throw new UnauthorizedError("Refresh token not found");
    }

    const user = await User.findById(decoded.id);
    if (!user || user.status === "suspended") {
      throw new UnauthorizedError("User not found or suspended");
    }

    if (user.tokenVersion !== decoded.tokenVersion) {
      throw new UnauthorizedError("Session has expired, please log in again");
    }

    if (deviceId) {
      const dev = await Device.findOne({ userId: user._id, deviceId });
      if (dev && dev.revokedAt) {
        throw new ForbiddenError("This device has been revoked");
      }
    }

    // Rotate token: revoke old one, issue new one
    storedToken.revokedAt = new Date();
    await storedToken.save();

    const authUser: AuthenticatedUser = {
      id: user._id,
      email: user.email,
      role: user.role,
      tokenVersion: user.tokenVersion,
      deviceId,
    };

    const newAccessToken = TokenService.generateAccessToken(authUser);
    const newRefreshToken = TokenService.generateRefreshToken(user._id, user.tokenVersion);
    const newTokenHash = TokenService.hashToken(newRefreshToken);

    await RefreshToken.create({
      userId: user._id,
      tokenHash: newTokenHash,
      userAgent,
      ip,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });

    return {
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
    };
  }

  public static async logout(rawToken?: string): Promise<void> {
    if (rawToken) {
      const tokenHash = TokenService.hashToken(rawToken);
      await RefreshToken.updateOne({ tokenHash }, { revokedAt: new Date() });
    }
  }

  /** The signed-in parent's profile, fresh from the database (sign-up details included). */
  public static async getProfile(userId: string): Promise<Partial<IUser> & { childCount: number }> {
    const user = await User.findById(userId).lean();
    if (!user) throw new NotFoundError("User not found");
    const childCount = await Child.countDocuments({ ownerId: userId, deletedAt: null });
    return {
      _id: user._id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      phoneNumber: user.phoneNumber,
      country: user.country,
      childLimit: user.childLimit,
      childCount,
    };
  }

  /** The parent changes how many children may use the app (Settings). Never below the children already added. */
  public static async setChildLimit(userId: string, childLimit: number): Promise<{ childLimit: number; childCount: number }> {
    const childCount = await Child.countDocuments({ ownerId: userId, deletedAt: null });
    if (childLimit < childCount) {
      throw new BadRequestError(`You already have ${childCount} children in the app. Remove a child first, or choose ${childCount} or more.`);
    }
    await User.updateOne({ _id: userId }, { $set: { childLimit } });
    return { childLimit, childCount };
  }

  /** How many more children this account may add (Infinity for older accounts without a limit). */
  public static async childSlotsLeft(userId: string): Promise<number> {
    const user = await User.findById(userId).select("childLimit").lean();
    if (!user?.childLimit) return Infinity;
    const childCount = await Child.countDocuments({ ownerId: userId, deletedAt: null });
    return Math.max(0, user.childLimit - childCount);
  }

  /**
   * Permanently deletes the parent's account and everything tied to it
   * (Google Play requires an in-app way to delete an account).
   */
  public static async deleteAccount(userId: string): Promise<void> {
    await Promise.all([
      Child.deleteMany({ ownerId: userId }),
      FaceEmbedding.deleteMany({ ownerId: userId }),
      RefreshToken.deleteMany({ userId }),
      PasswordReset.deleteOne({ _id: userId }),
      Device.deleteMany({ userId }),
    ]);
    await User.deleteOne({ _id: userId });
    await AuditLog.create({
      actorId: userId,
      action: "user.account_deleted",
      targetType: "user",
      targetId: userId,
      meta: {},
    });
  }

  public static async logoutAll(userId: string): Promise<void> {
    await User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
    await RefreshToken.updateMany({ userId, revokedAt: null }, { revokedAt: new Date() });
    await AuditLog.create({
      actorId: userId,
      action: "user.sessions_revoked",
      targetType: "user",
      targetId: userId,
      meta: { scope: "all_sessions" },
    });
  }

  public static async verifyPin(userId: string, pin: string): Promise<{ pinToken: string }> {
    const user = await User.findById(userId).select("+pinHash");
    if (!user) {
      throw new NotFoundError("User not found");
    }

    if (!user.pinHash) {
      throw new BadRequestError("No PIN configured on this account. Please set a 4-digit PIN first.");
    }

    // Lockout check
    if (user.pinLockedUntil && user.pinLockedUntil > new Date()) {
      const remainingMinutes = Math.ceil((user.pinLockedUntil.getTime() - Date.now()) / (60 * 1000));
      throw new PinLockedError(remainingMinutes);
    }

    const isMatch = await bcrypt.compare(pin, user.pinHash);
    if (!isMatch) {
      user.pinFailedAttempts += 1;
      if (user.pinFailedAttempts >= 5) {
        user.pinLockedUntil = new Date(Date.now() + 15 * 60 * 1000); // 15 min lockout
        await user.save();
        await AuditLog.create({
          actorId: userId,
          action: "pin.lockout",
          targetType: "user",
          targetId: userId,
          meta: { failedAttempts: user.pinFailedAttempts },
        });
        throw new PinLockedError(15);
      }
      await user.save();
      throw new UnauthorizedError(`Incorrect PIN. ${5 - user.pinFailedAttempts} attempts remaining.`);
    }

    // Success: reset attempts
    user.pinFailedAttempts = 0;
    user.pinLockedUntil = null;
    await user.save();

    const pinToken = TokenService.generatePinToken(user._id, user.email);
    return { pinToken };
  }

  public static async changePin(userId: string, newPin: string, currentPin?: string): Promise<void> {
    const user = await User.findById(userId).select("+pinHash");
    if (!user) {
      throw new NotFoundError("User not found");
    }

    if (user.pinHash && currentPin) {
      const isMatch = await bcrypt.compare(currentPin, user.pinHash);
      if (!isMatch) {
        throw new UnauthorizedError("Current PIN is incorrect");
      }
    }

    user.pinHash = await bcrypt.hash(newPin, 10);
    user.pinFailedAttempts = 0;
    user.pinLockedUntil = null;
    await user.save();

    await AuditLog.create({
      actorId: userId,
      action: "pin.changed",
      targetType: "user",
      targetId: userId,
      meta: {},
    });
  }

  public static async changePassword(userId: string, currentPass: string, newPass: string): Promise<void> {
    const user = await User.findById(userId).select("+passwordHash");
    if (!user) {
      throw new NotFoundError("User not found");
    }

    const isMatch = await bcrypt.compare(currentPass, user.passwordHash);
    if (!isMatch) {
      throw new UnauthorizedError("Current password is incorrect");
    }

    user.passwordHash = await bcrypt.hash(newPass, 12);
    user.tokenVersion += 1; // invalidate all sessions
    await user.save();

    await RefreshToken.updateMany({ userId, revokedAt: null }, { revokedAt: new Date() });
  }

  private static resetCodeHash(userId: string, code: string): string {
    return crypto.createHmac("sha256", env.JWT_PIN_SECRET).update(`password-reset:${userId}:${code}`).digest("hex");
  }

  /**
   * Emails a 6-digit code. The caller gets the same answer whether or not the email has an account,
   * so nobody can use this to find out who is registered.
   *
   * Without the code step it returns the code, and the app fills it in by itself. That happens on a development
   * server without an email account, and on any server with PASSWORD_RESET_WITHOUT_CODE=true (testing phase only:
   * anyone who knows a parent's email can then take over the account).
   */
  public static async requestPasswordReset(email: string, language?: string): Promise<string | undefined> {
    const testingPhase = env.PASSWORD_RESET_WITHOUT_CODE;
    const withoutCode = testingPhase || (env.NODE_ENV !== "production" && !isMailConfigured());
    if (!withoutCode && !isMailConfigured()) {
      logger.error("Password reset requested but SMTP_HOST / SMTP_USER / SMTP_PASS are not set");
      throw new AppError("Password reset by email is not available right now. Please contact support.", 503, "MAIL_NOT_CONFIGURED");
    }
    // therapists and teachers can see several families' children: never without the code in the testing phase
    const roles = testingPhase ? ["parent"] : ["parent", "slp", "educator"];
    const user = await User.findOne({ email, status: "active", role: { $in: roles } }).lean();
    if (!user) {
      if (withoutCode) throw new NotFoundError("No account uses this email.");
      return undefined;
    }

    const now = Date.now();
    const earlier = await PasswordReset.findById(user._id).lean();
    const open = earlier && earlier.windowEndsAt.getTime() > now ? earlier : null;
    // at most one email a minute and five an hour per account
    if (!withoutCode && open && (now - open.lastSentAt.getTime() < RESET_RESEND_MS || open.sentCount >= RESET_MAX_PER_HOUR)) return undefined;

    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
    await PasswordReset.findByIdAndUpdate(
      user._id,
      {
        codeHash: this.resetCodeHash(user._id, code),
        codeExpiresAt: new Date(now + RESET_CODE_MS),
        attempts: 0,
        sentCount: (open?.sentCount ?? 0) + 1,
        lastSentAt: new Date(now),
        windowEndsAt: open?.windowEndsAt ?? new Date(now + 60 * 60 * 1000),
      },
      { upsert: true }
    );

    if (withoutCode) return code;
    // not awaited: the answer must not take longer for emails that have an account
    void sendMail({ to: user.email, ...resetEmail(code, language) }).catch((err) =>
      logger.error({ err: (err as Error).message }, "Could not send the password reset email")
    );
    return undefined;
  }

  /** Sets a new password with the emailed code; the code works once and every device is signed out. */
  public static async resetPassword(email: string, code: string, newPassword: string): Promise<void> {
    const invalid = () => new BadRequestError("This code is wrong or has expired. Check the email, or ask for a new code.", "INVALID_RESET_CODE");
    const user = await User.findOne({ email, status: "active", role: { $in: ["parent", "slp", "educator"] } }).lean();
    if (!user) throw invalid();

    // counting the try and checking the limit in one step, so parallel guesses cannot get extra tries
    const record = await PasswordReset.findOneAndUpdate(
      { _id: user._id, attempts: { $lt: RESET_MAX_ATTEMPTS }, codeExpiresAt: { $gt: new Date() } },
      { $inc: { attempts: 1 } }
    ).lean();
    const codeHash = this.resetCodeHash(user._id, code);
    if (!record || !crypto.timingSafeEqual(Buffer.from(record.codeHash), Buffer.from(codeHash))) throw invalid();
    const used = await PasswordReset.deleteOne({ _id: user._id, codeHash });
    if (used.deletedCount !== 1) throw invalid();

    const passwordHash = await bcrypt.hash(newPassword, 12);
    await User.updateOne({ _id: user._id }, { $set: { passwordHash }, $inc: { tokenVersion: 1 } });
    await RefreshToken.updateMany({ userId: user._id, revokedAt: null }, { revokedAt: new Date() });
    forgetCachedAccount(user._id); // so old sessions stop and the new sign-in works at once
    await AuditLog.create({
      actorId: user._id,
      action: "user.password_reset",
      targetType: "user",
      targetId: user._id,
      meta: {},
    });
  }

  public static async setupMfa(userId: string): Promise<{ secret: string; qrCode: string }> {
    const user = await User.findById(userId);
    if (!user) {
      throw new NotFoundError("User not found");
    }

    const secret = speakeasy.generateSecret({
      name: `AngelTalk (${user.email})`,
      issuer: "Angel Talk",
    });

    user.mfaSecret = secret.base32;
    await user.save();

    const qrCode = await qrcode.toDataURL(secret.otpauth_url || "");
    return {
      secret: secret.base32,
      qrCode,
    };
  }

  public static async verifyMfa(userId: string, token: string): Promise<boolean> {
    const user = await User.findById(userId).select("+mfaSecret");
    if (!user || !user.mfaSecret) {
      throw new BadRequestError("MFA setup has not been initiated");
    }

    const verified = speakeasy.totp.verify({
      secret: user.mfaSecret,
      encoding: "base32",
      token,
      window: 1,
    });

    if (!verified) {
      throw new UnauthorizedError("Invalid verification code");
    }

    user.mfaEnabled = true;
    await user.save();
    return true;
  }
}

