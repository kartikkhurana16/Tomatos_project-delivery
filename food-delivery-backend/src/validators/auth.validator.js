import { z } from "zod";

// Emails are trimmed and stored in lowercase.
export const emailSchema = z
  .string({ error: "Email is required" })
  .trim()
  .toLowerCase()
  .pipe(z.email("Invalid email address").max(254, "Email is too long"));

// bcrypt only uses the first 72 bytes, so the limit is in bytes, not characters.
export const passwordSchema = z
  .string({ error: "Password is required" })
  .refine((value) => Buffer.byteLength(value, "utf8") >= 8, "Password must be at least 8 bytes")
  .refine((value) => Buffer.byteLength(value, "utf8") <= 72, "Password must be at most 72 bytes");

export const nameSchema = z
  .string({ error: "Name is required" })
  .trim()
  .min(1, "Name is required")
  .max(100, "Name must be at most 100 characters");

// Any other field (including "role") is stripped.
export const signupSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string({ error: "Password is required" }).min(1, "Password is required").max(1024),
});

export const refreshSchema = z.object({
  refreshToken: z.string({ error: "refreshToken is required" }).min(1).max(512),
});

export const forgotPasswordSchema = z.object({
  email: emailSchema,
});

export const resetPasswordSchema = z.object({
  resetToken: z
    .string({ error: "resetToken is required" })
    .regex(/^[A-Za-z0-9_-]{43}$/, "Invalid reset token"),
  newPassword: passwordSchema,
});
