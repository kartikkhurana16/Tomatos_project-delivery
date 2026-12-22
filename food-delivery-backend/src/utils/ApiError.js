export class ApiError extends Error {
  constructor(statusCode, code, message, details) {
    super(message);
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.code = code;
    if (details !== undefined) this.details = details;
  }

  static badRequest(message = "Bad request", details) {
    return new ApiError(400, "BAD_REQUEST", message, details);
  }

  static unauthorized(message = "Unauthorized", details) {
    return new ApiError(401, "UNAUTHORIZED", message, details);
  }

  static forbidden(message = "Forbidden", details) {
    return new ApiError(403, "FORBIDDEN", message, details);
  }

  static notFound(message = "Resource not found", details) {
    return new ApiError(404, "NOT_FOUND", message, details);
  }

  static conflict(message = "Conflict", details) {
    return new ApiError(409, "CONFLICT", message, details);
  }
}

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
  } else {
    // Log server-side only. Never log request headers or bodies (tokens, passwords).
    console.error("Unexpected error:", err);
    apiError = new ApiError(500, "INTERNAL_SERVER_ERROR", "An unexpected error occurred");
  }

  const body = { error: { code: apiError.code, message: apiError.message } };
  if (apiError.details !== undefined) body.error.details = apiError.details;

  res.status(apiError.statusCode).json(body);
}
