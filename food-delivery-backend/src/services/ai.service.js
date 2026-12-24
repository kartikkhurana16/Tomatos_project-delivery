import { readFileSync } from "node:fs";
import { GoogleGenAI } from "@google/genai";
import { env } from "../config/env.js";
import { ApiError } from "../utils/ApiError.js";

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
  previousInteractionId,
  systemInstruction = SUPPORT_SYSTEM_PROMPT
}) {
  const ai = getClient();
  try {
    return await ai.interactions.create({
      model: env.GEMINI_MODEL,
      input,
      system_instruction: systemInstruction,
      ...(tools ? { tools } : {}),
      ...(previousInteractionId ? { previous_interaction_id: previousInteractionId } : {}),
    });
  } catch (err) {
    console.error(`Gemini request failed (status ${err.status ?? "?"}): ${err.name}`);
    throw ApiError.serviceUnavailable("AI support is temporarily unavailable");
  }
}

/** The function_call steps of an interaction: [{ id, name, arguments }]. */
export const functionCallsOf = (interaction) =>
  (interaction.steps ?? []).filter((step) => step.type === "function_call");
