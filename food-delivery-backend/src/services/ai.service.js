import { readFileSync } from "node:fs";
import { GoogleGenAI } from "@google/genai";
import { env } from "../config/env.js";
import { ApiError } from "../utils/ApiError.js";
import { getOrderSupportFacts } from "./support.service.js";
import { AI_TOOLS, runToolCalls } from "./ai.tools.js";

/** The support chatbot's system prompt, read once from src/prompts (kept there exactly as written). */
export const SUPPORT_SYSTEM_PROMPT = readFileSync(
  new URL("../prompts/support-system-prompt.txt", import.meta.url),
  "utf8",
);

let client = null;

export const isAiConfigured = () => Boolean(env.GEMINI_API_KEY && env.GEMINI_MODEL);

function getClient() {
  if (!isAiConfigured()) throw ApiError.serviceUnavailable("AI support is not configured");
  if (!client) client = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  return client;
}


export async function askGemini({
  input,
  tools,
  toolChoice,
  temperature,
  previousInteractionId,
  systemInstruction = SUPPORT_SYSTEM_PROMPT,
  timeoutMs = 60_000,

}) {
  const ai = getClient();
  try {
    return await ai.interactions.create(
      {
        model: env.GEMINI_MODEL,
        input,
        system_instruction: systemInstruction,
        ...(tools ? { tools } : {}),
        generation_config: {
          ...(toolChoice ? { tool_choice: toolChoice } : {}),
          ...(temperature !== undefined ? { temperature } : {}),
        },
        ...(previousInteractionId ? { previous_interaction_id: previousInteractionId } : {}),
      },
        { timeout: timeoutMs, maxRetries: 0 },
    );
  } catch (err) {
    const timeout = /timeout|abort|interrupted/i.test(`${err.name} ${err.constructor?.name}`);
    console.error(`Gemini request failed (status ${err.status ?? "?"}${timeout ? ", timeout" : ""}): ${String(err.message).slice(0, 300)}`);    const apiError = ApiError.serviceUnavailable("AI support is temporarily unavailable");
    apiError.gemini = { status: err.status ?? null, timeout };
    throw apiError;
  }
}

/** The function_call steps of an interaction: [{ id, name, arguments }]. */
export const functionCallsOf = (interaction) =>
  (interaction.steps ?? []).filter((step) => step.type === "function_call");


const MAX_GEMINI_CALLS = 3;
const TOTAL_TIME_LIMIT_MS = 60_000;
// Low: support answers should stick to the tool facts, not be creative.
const SUPPORT_TEMPERATURE = 0.2;

const STATUS_SENTENCE = {
  PLACED: (f) =>
    f.payment_status === "PAID"
      ? "Your order is waiting for the restaurant to accept it."
      : "Your order is waiting for payment.",
  ACCEPTED: () => "The restaurant is preparing your food.",
  READY: (f) =>
    f.rider_assigned
      ? "Your food is ready and a rider is going to collect it."
      : "Your food is ready and we are finding a rider.",
  PICKED_UP: () => "The rider is on the way with your order.",
  DELIVERED: () => "Your order was delivered.",
  CANCELLED: (f) =>
    f.payment_status === "REFUNDED"
      ? "Your order was cancelled and your payment has been refunded."
      : "Your order was cancelled.",
};

const DELAY_SENTENCE = {
  PAYMENT_PENDING: "we have not received the payment yet.",
  RESTAURANT_NOT_ACCEPTED: "the restaurant has not accepted it yet.",
  KITCHEN_DELAY: "the restaurant is taking longer than usual to prepare it.",
  NO_RIDER_AVAILABLE: "we are still looking for a rider.",
  RIDER_OFFLINE: "we can't see the rider's location right now.",
  RIDER_LATE_TO_PICKUP: "the rider is taking longer than usual to reach the restaurant.",
  DELIVERY_DELAY: "the delivery is taking longer than expected.",
};

/** A plain answer built only from the real facts (used whenever Gemini cannot be used). */
export function templateAnswer(facts) {
  const parts = [STATUS_SENTENCE[facts.status]?.(facts) ?? "I don't have that information right now."];
  if (facts.eta_minutes !== null && (facts.status === "READY" || facts.status === "PICKED_UP")) {
    parts.push(`It should arrive in about ${facts.eta_minutes} minutes.`);
  }
  if (facts.is_late && DELAY_SENTENCE[facts.delay_reason]) {
    parts.push(`It is running late because ${DELAY_SENTENCE[facts.delay_reason]}`);
  }
  return parts.join(" ");
}

class Fallback extends Error {
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

function fallbackReason(err) {
  if (err instanceof Fallback) return err.reason;
  if (err?.gemini?.timeout) return "TIMEOUT";
  if (err?.gemini?.status === 429) return "RATE_LIMITED";
  if (err?.gemini) return `GEMINI_ERROR_${err.gemini.status ?? "NETWORK"}`;
  return "ERROR";
}

/** The final plain-text answer; throws Fallback("EMPTY_ANSWER") if there is none. */
function answerText(interaction) {
  const text = typeof interaction.output_text === "string" ? interaction.output_text.trim() : "";
  if (text === "") throw new Fallback("EMPTY_ANSWER");
  return text;
}

const STATUS_CLAIMS = [
  { pattern: /\bdelivered\b/i, holds: (f) => f.status === "DELIVERED" },
  { pattern: /\bcancell?ed\b/i, holds: (f) => f.status === "CANCELLED" },
  { pattern: /\brefund(ed)?\b/i, holds: (f) => f.payment_status === "REFUNDED" },
];
const NOT_A_CLAIM =
  /\b(not|never|no|hasn.t|haven.t|isn.t|wasn.t|yet|will be|to be|being|once|when|until|before|cannot|can.t)\b/i;


const contradictsFacts = (text, facts) =>
  text
    .split(/[.!?\n]+/)
    .some(
      (sentence) =>
        !NOT_A_CLAIM.test(sentence) &&
        STATUS_CLAIMS.some((claim) => claim.pattern.test(sentence) && !claim.holds(facts)),
    );

export async function answerQuestion(question, orderId) {
  const deadline = Date.now() + TOTAL_TIME_LIMIT_MS;
  const facts = await getOrderSupportFacts(orderId); // 404 if the order does not exist
  const result = (answer) => ({
    answer,
    order_id: orderId,
    status: facts.status,
    delay_reason: facts.delay_reason,
  });
  const fallback = (reason) => {
    console.warn(`AI support used the template answer (${reason})`);
    return result(templateAnswer(facts));
  };

  if (!isAiConfigured()) return fallback("NOT_CONFIGURED");

  let calls = 0;
  async function call(params) {
    for (;;) {
      const timeLeft = deadline - Date.now();
      if (timeLeft <= 0) throw new Fallback("TIMEOUT");
      if (calls >= MAX_GEMINI_CALLS) throw new Fallback("CALL_LIMIT");
      calls += 1;
      try {
        return await askGemini({ ...params, timeoutMs: timeLeft });
      } catch (err) {
        const temporary = err?.gemini && !err.gemini.timeout && err.gemini.status >= 500;
        if (!temporary) throw err; // 429, other 4xx, timeouts: no retry
      }
    }
  }

  try {
    const first = await call({
      input: question,
      tools: AI_TOOLS,
      toolChoice: "any",
      temperature: SUPPORT_TEMPERATURE,
    });
    const functionCalls = functionCallsOf(first);
    if (functionCalls.length === 0) throw new Fallback("NO_TOOL_CALL");

    const toolResults = await runToolCalls(functionCalls, orderId); // model arguments ignored
    const final = await call({
      previousInteractionId: first.id,
      input: toolResults,
      temperature: SUPPORT_TEMPERATURE,
    });

    const text = answerText(final);
    if (contradictsFacts(text, facts)) throw new Fallback("STATUS_MISMATCH");
    return result(text);
  } catch (err) {
    return fallback(fallbackReason(err));
  }
}
