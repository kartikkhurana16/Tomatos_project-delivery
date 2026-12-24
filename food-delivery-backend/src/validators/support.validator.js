import { z } from "zod";

/*
 * POST /api/support/ask body. Unknown fields (e.g. a customerId) are stripped: the customer is
 * always the one in the access token.
 */
export const askSupportSchema = z.object({
  question: z
    .string({ error: "question is required and must be text" })
    .trim()
    .min(1, "question is required")
    .max(1000, "question must be at most 1000 characters"),
  order_id: z.uuid("order_id must be a valid UUID").transform((id) => id.toLowerCase()).optional(),
});
