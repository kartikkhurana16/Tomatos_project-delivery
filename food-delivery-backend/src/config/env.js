import "dotenv/config";
import { z } from "zod";

export const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  DATABASE_URL: z.string({ error: "DATABASE_URL is required" }).min(1, "DATABASE_URL is required"),
  // Migrations only (read by the Prisma CLI through directUrl in schema.prisma); the app never uses it.
  DIRECT_URL: z.string().min(1).optional(),
  REDIS_URL: z.string({ error: "REDIS_URL is required" }).min(1, "REDIS_URL is required"),
  // Optional: put auth data (sessions, reset tokens) on its own Redis. Defaults to REDIS_URL.
  AUTH_REDIS_URL: z.string().min(1).optional(),
  JWT_SECRET: z
    .string({ error: "JWT_SECRET is required" })
    .min(32, "JWT_SECRET must be at least 32 characters long"),
  ACCESS_TOKEN_MINUTES: z.coerce.number().int().positive().default(90),
  REFRESH_TOKEN_DAYS: z.coerce.number().int().positive().default(7),
  // Optional: HMAC key for payment webhooks. Unset -> POST /api/payments/webhook returns 503.
  PAYMENT_WEBHOOK_SECRET: z
    .string()
    .min(32, "PAYMENT_WEBHOOK_SECRET must be at least 32 characters long")
    .optional(),
  CORS_ORIGIN: z.string().min(1).default("http://localhost:5173"),
  // Optional: Google Gemini (AI support). Unset -> AI features answer 503; the server still starts.
  // An empty value ("GEMINI_API_KEY=") counts as unset.
  GEMINI_API_KEY: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(1).optional()),
  GEMINI_MODEL: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(1).optional()),
  // Eval test hook (POST /api/eval/actors). On only when exactly "true"; anything else is off.
  EVAL_HOOKS_ENABLED: z
    .string()
    .optional()
    .transform((value) => value === "true"),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // Print only variable names and rule messages, never the values themselves.
  const problems = parsed.error.issues
    .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
    .join("\n");
  console.error(`Invalid environment configuration:\n${problems}`);
  process.exit(1);
}

// The eval hook creates accounts and tokens with no login: never allow it in production.
if (parsed.data.EVAL_HOOKS_ENABLED && parsed.data.NODE_ENV === "production") {
  console.error("Invalid environment configuration:\n  - EVAL_HOOKS_ENABLED must not be true when NODE_ENV is production");
  process.exit(1);
}

export const env = Object.freeze({
  ...parsed.data,
  // True only when NODE_ENV is explicitly "development". NODE_ENV above falls back to
  // "development" when unset; use this flag for anything that must not run by default.
  IS_DEVELOPMENT: process.env.NODE_ENV === "development",
});
