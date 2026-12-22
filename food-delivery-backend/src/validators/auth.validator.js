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

// ---- Restaurant and rider signup -------------------------------------------
// 10–15 digits, optional leading "+". Spaces, dashes and brackets are removed first.
export const phoneSchema = z
  .string({ error: "Phone is required" })
  .trim()
  .transform((value) => value.replace(/[\s()-]/g, ""))
  .pipe(z.string().regex(/^\+?[0-9]{10,15}$/, "Phone must be 10–15 digits, optionally starting with +"));

export const coordinate = (label, limit) =>
  z
    .number({ error: `${label} must be a number` })
    .min(-limit, `${label} must be between -${limit} and ${limit}`)
    .max(limit, `${label} must be between -${limit} and ${limit}`);

const optionalText = (label, max) =>
  z
    .string({ error: `${label} must be a string` })
    .trim()
    .max(max, `${label} must be at most ${max} characters`)
    .optional()
    .transform((value) => value || undefined); // "" -> not set

// Any other field (id, role, isActive, capacity, ...) is stripped.
export const restaurantSignupSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
  phone: phoneSchema,
  address: z
    .string({ error: "Address is required" })
    .trim()
    .min(1, "Address is required")
    .max(500, "Address must be at most 500 characters"),
  lat: coordinate("lat", 90),
  lng: coordinate("lng", 180),
  description: optionalText("Description", 1000),
});

// Any other field (id, role, isActive, capacity, ...) is stripped.
export const riderSignupSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
  phone: phoneSchema,
  vehicleNumber: optionalText("Vehicle number", 20),
});
