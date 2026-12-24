import { getOrderSupportFacts } from "./support.service.js";

/*
 * Read-only tools Gemini may call while answering a customer.
 * The model never chooses the order: the tools take NO arguments, and our code passes the
 * order id, already checked to belong to the logged-in customer. Any arguments the model
 * sends are ignored.
 * Results contain only safe fields (an allowlist): never emails, phones, addresses, ids or tokens.
 */

const NO_ARGUMENTS = { type: "object", properties: {} };

/** Function declarations for askGemini({ tools }). */
export const AI_TOOLS = Object.freeze([
  {
    type: "function",
    name: "get_order_status",
    description:
      "Get the current status of the customer's order: status, payment status, whether a rider is assigned, the rider's distance, the estimated minutes to delivery and how long it has been in the current status.",
    parameters: NO_ARGUMENTS,
  },
  {
    type: "function",
    name: "get_delay_reason",
    description:
      "Find out whether the customer's order is late and, if it is, the reason, with the current status and how long it has been in it.",
    parameters: NO_ARGUMENTS,
  },
]);

// The only fields each tool may return.
const TOOL_FIELDS = {
  get_order_status: [
    "status",
    "payment_status",
    "rider_assigned",
    "rider_distance_km",
    "eta_minutes",
    "minutes_in_current_stage",
  ],
  get_delay_reason: ["status", "is_late", "delay_reason", "minutes_in_current_stage"],
};

const pick = (facts, fields) => Object.fromEntries(fields.map((field) => [field, facts[field]]));

/**
 * Run one tool for an order that already belongs to the customer.
 * Returns the safe fields, or { error } (unknown tool, or the facts could not be read), so the
 * model can say it does not have that information right now.
 */
export async function runAiTool(name, orderId) {
  const fields = TOOL_FIELDS[name];
  if (!fields) return { error: "unknown_tool" };
  try {
    return pick(await getOrderSupportFacts(orderId), fields);
  } catch {
    return { error: "information_unavailable" };
  }
}

/**
 * Answer every function call in a Gemini interaction for this order:
 * [{ type: "function_result", name, call_id, result }] (result as JSON text), ready to send
 * back as the next askGemini input.
 */
export async function runToolCalls(functionCalls, orderId) {
  return Promise.all(
    functionCalls.map(async (call) => ({
      type: "function_result",
      name: call.name,
      call_id: call.id,
      result: JSON.stringify(await runAiTool(call.name, orderId)),
    })),
  );
}
