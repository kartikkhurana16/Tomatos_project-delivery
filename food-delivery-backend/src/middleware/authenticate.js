import { verifyToken } from "./jwt.js";
import { ApiError } from "../utils/ApiError.js";

/**
 * Read a Bearer token from the Authorization header, verify it and set req.user.
 */
export function authenticate(req, _res, next) {
  const header = req.get("authorization");
  if (!header) {
    throw ApiError.unauthorized("Missing Authorization header");
  }

  const parts = header.trim().split(/\s+/);
  if (parts.length !== 2 || !/^Bearer$/i.test(parts[0])) {
    throw ApiError.unauthorized("Malformed Authorization header");
  }

  // verifyToken checks signature, expiry and that id/role are valid.
  const decoded = verifyToken(parts[1]);

  req.user = {
    id: decoded.id,
    role: decoded.role,
  };

  next();
}
