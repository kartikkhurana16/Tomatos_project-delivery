import { z } from "zod";
import { nameSchema } from "./auth.validator.js";

// Only the name can be changed; any other field is rejected.
export const updateProfileSchema = z.strictObject({
  name: nameSchema,
});

export const listUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
