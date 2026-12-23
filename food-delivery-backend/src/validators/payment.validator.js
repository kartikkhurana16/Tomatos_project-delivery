import { z } from "zod";

// Body of POST /api/payments/webhook (mock provider). Amount is in paise.
// Event ids may not contain ":", so they can never clash with mock refund ids ("refund:<orderId>").
export const paymentWebhookSchema = z.object({
  id: z
    .string({ error: "Event id is required" })
    .regex(/^[A-Za-z0-9_-]{1,255}$/, "Event id must be 1–255 letters, digits, _ or -"),
  type: z.literal("payment.succeeded", { error: 'type must be "payment.succeeded"' }),
  orderId: z.uuid("orderId must be a valid UUID").transform((id) => id.toLowerCase()),
  amount: z
    .number({ error: "amount must be a number" })
    .int("amount must be a whole number of paise")
    .min(1, "amount must be at least 1 paisa"),
});
