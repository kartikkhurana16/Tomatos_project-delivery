import { z } from "zod";
import { coordinate } from "./auth.validator.js";

export const ORDER_STATUSES = ["PLACED", "ACCEPTED", "READY", "PICKED_UP", "DELIVERED", "CANCELLED"];

// Header names are lowercase in req.headers. 1–255 visible ASCII characters (a UUID is typical).
export const idempotencyHeaderSchema = z.object({
  "idempotency-key": z
    .string({ error: "Idempotency-Key header is required" })
    .trim()
    .regex(/^[\x21-\x7E]{1,255}$/, "Idempotency-Key must be 1–255 visible ASCII characters"),
});

const orderItemSchema = z.object({
  name: z
    .string({ error: "Item name is required" })
    .trim()
    .min(1, "Item name is required")
    .max(100, "Item name must be at most 100 characters"),
  quantity: z
    .number({ error: "Quantity must be a number" })
    .int("Quantity must be a whole number")
    .min(1, "Quantity must be at least 1")
    .max(50, "Quantity must be at most 50"),
  // Paise. Upper limit: ₹1,00,000 per unit.
  unitPrice: z
    .number({ error: "unitPrice must be a number" })
    .int("unitPrice must be a whole number of paise")
    .min(1, "unitPrice must be at least 1 paisa")
    .max(10_000_000, "unitPrice must be at most 10000000 paise"),
});

// Any other field (total, customerId, status, pickup*, ...) is stripped: the server sets those.
export const createOrderSchema = z.object({
  restaurantId: z.uuid("restaurantId must be a valid UUID").transform((id) => id.toLowerCase()),
  items: z
    .array(orderItemSchema, { error: "items must be an array" })
    .min(1, "At least one item is required")
    .max(50, "At most 50 items per order"),
  deliveryAddress: z
    .string({ error: "Delivery address is required" })
    .trim()
    .min(1, "Delivery address is required")
    .max(500, "Delivery address must be at most 500 characters"),
  deliveryLat: coordinate("deliveryLat", 90),
  deliveryLng: coordinate("deliveryLng", 180),
});

export const orderIdParamsSchema = z.object({
  id: z.uuid("Order id must be a valid UUID"),
});

export const listRestaurantOrdersQuerySchema = z.object({
  status: z.enum(ORDER_STATUSES, { error: `status must be one of ${ORDER_STATUSES.join(", ")}` }).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

// Any status is accepted here; order-status.rules.js decides which transitions are allowed (403/409).
export const updateOrderStatusSchema = z.object({
  status: z.enum(ORDER_STATUSES, { error: `status must be one of ${ORDER_STATUSES.join(", ")}` }),
});
