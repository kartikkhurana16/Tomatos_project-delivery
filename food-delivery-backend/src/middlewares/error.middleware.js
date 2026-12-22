import { ApiError } from "../utils/ApiError.js";

// Prisma errors that mean "the database cannot be reached right now".
const DB_UNAVAILABLE_CODES = new Set(["P1001", "P1002", "P1008", "P1017", "P2024"]);

/** Turns any request that matched no route into a 404. Register after all routes. */
export function notFoundHandler(req, _res, next) {
  next(ApiError.notFound(`Route ${req.method} ${req.path} not found`));
}

/** Converts any thrown error into the standard error response. Register last. */
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, _req, res, next) {
  if (res.headersSent) return next(err);

  let apiError;
  if (err instanceof ApiError) {
    apiError = err;
  } else if (err?.type === "entity.parse.failed") {
    apiError = new ApiError(400, "INVALID_JSON", "Request body contains invalid JSON");
  } else if (err?.type === "entity.too.large") {
    apiError = new ApiError(413, "PAYLOAD_TOO_LARGE", "Request body is too large");
  } else if (
    err?.name === "PrismaClientInitializationError" ||
    DB_UNAVAILABLE_CODES.has(err?.code)
  ) {
    console.error(`Database unavailable: ${err.code ?? err.name}`);
    apiError = ApiError.serviceUnavailable("Database is temporarily unavailable");
  } else {
    // Log server-side only. Never log request headers or bodies (tokens, passwords).
    console.error("Unexpected error:", err);
    apiError = new ApiError(500, "INTERNAL_SERVER_ERROR", "An unexpected error occurred");
  }

  const body = { error: { code: apiError.code, message: apiError.message } };
  if (apiError.details !== undefined) body.error.details = apiError.details;

  res.status(apiError.statusCode).json(body);
}
