import { ApiError } from "../utils/ApiError.js";

/*
 * Helpers shared by every Redis store (auth.store.js today; cart/order stores later).
 */

/** Build a key function for one store's namespace: namespacedKey("auth")("session", id) -> "auth:session:<id>". */
export function namespacedKey(namespace) {
  return (...parts) => [namespace, ...parts].join(":");
}

/**
 * Run a Redis operation; turn connection problems into a fast 503.
 * `serviceName` appears in the error message, e.g. "Session service".
 */
export async function withRedis(serviceName, operation) {
  try {
    return await operation();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error(`Redis error (${serviceName}): ${err.message}`);
    throw ApiError.serviceUnavailable(`${serviceName} is temporarily unavailable`);
  }
}

/** Throw the first error from a MULTI/EXEC result, if any. */
export function assertExecOk(results) {
  const failed = results?.find(([err]) => err);
  if (failed) throw failed[0];
  return results;
}
