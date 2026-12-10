import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const featureFlag = z.enum(["true", "false"]).default("false").transform((value) => value === "true");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().default(4000),
  MONGO_URI: z.string().min(1, "MONGO_URI is required"),
  REDIS_URL: z.string().optional(),
  
  // JWT Secrets
  JWT_ACCESS_SECRET: z.string().min(16, "JWT_ACCESS_SECRET must be at least 16 characters"),
  JWT_REFRESH_SECRET: z.string().min(16, "JWT_REFRESH_SECRET must be at least 16 characters"),
  JWT_PIN_SECRET: z.string().min(16, "JWT_PIN_SECRET must be at least 16 characters"),
  
  // CORS
  CORS_ORIGIN: z.string().default("*"),
  TRUST_PROXY_HOPS: z.coerce.number().int().nonnegative().default(0),
  
  // Superadmin Seed Credentials
  ADMIN_EMAIL: z.string().email().default("angeltalkadmin@angeltalk.sa"),
  ADMIN_PASSWORD: z.string().min(8).default("admin123"),
  
  // Feature Flags & Security
  FACE_SERVER_TEMPLATES: featureFlag,
  ENABLE_WHISPER: featureFlag,
  ENABLE_IMAGE_GEN: featureFlag,
  
  // Storage (S3 / Cloudflare R2 / MinIO / Saudi Sovereign Cloud)
  AWS_REGION: z.string().default("me-central-1"),
  AWS_ENDPOINT: z.string().optional(),
  AWS_ACCESS_KEY_ID: z.string().optional(),
  AWS_SECRET_ACCESS_KEY: z.string().optional(),
  S3_BUCKET_NAME: z.string().default("angel-talk-media"),
  BACKUP_STORAGE_DIR: z.string().default(".data/encrypted-backups"),
  
  // External Provider Keys
  GOOGLE_TTS_API_KEY: z.string().optional(),
  GOOGLE_TTS_REGION: z.string().default("me-central1"),
  OPENAI_API_KEY: z.string().optional(),
  // TESTING PHASE ONLY: "true" lets a parent set a new password with the email alone, also on the live server.
  // Anyone who knows a parent's email can then take over the account. Set to false before real families use the app.
  PASSWORD_RESET_WITHOUT_CODE: featureFlag,
  // Email account used for password-reset codes
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().default(465),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().optional(),
  SMS_PROVIDER: z.enum(["mock", "unifonic", "twilio"]).default("mock"),
  SMS_API_KEY: z.string().optional(),
  SMS_SENDER_ID: z.string().default("AngelTalk"),
});

// A live server must not run with the development admin password or a short, guessable one.
const productionChecked = envSchema.superRefine((v, ctx) => {
  if (v.NODE_ENV !== "production") return;
  if (v.ADMIN_PASSWORD.trim().length < 12 || v.ADMIN_PASSWORD === "ChangeMe123!SafeAdmin") {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["ADMIN_PASSWORD"],
      message: "Set a unique production ADMIN_PASSWORD with at least 12 characters.",
    });
  }
});

const parsedEnv = productionChecked.safeParse(process.env);

if (!parsedEnv.success) {
  // eslint-disable-next-line no-console
  console.error("FATAL: Environment validation failed with issues:", parsedEnv.error.format());
  process.exit(1);
}

export const env = parsedEnv.data;
export type Env = z.infer<typeof envSchema>;

