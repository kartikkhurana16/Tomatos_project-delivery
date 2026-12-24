import { z } from "zod";

/** /api/riders/:id/offers/:offerId/... — both UUIDs (ids are stored lowercase). */
export const riderOfferParamsSchema = z.object({
  id: z.uuid("Rider id must be a valid UUID").transform((id) => id.toLowerCase()),
  offerId: z.uuid("Offer id must be a valid UUID").transform((id) => id.toLowerCase()),
});
