import { ApiError } from "../utils/ApiError.js";

export const ROLES = Object.freeze(["CUSTOMER", "RESTAURANT", "RIDER", "ADMIN"]);

/**
 * Allow the request only if the authenticated user has one of the given roles.
 * Must run after `authenticate`.
 *
 * Usage: requireRole("CUSTOMER", "ADMIN")
 */
export function requireRole(...roles) {
  if (roles.length === 0) {
    throw new Error("requireRole() needs at least one role");
  }
  for (const role of roles) {
    if (!ROLES.includes(role)) throw new Error(`requireRole(): unknown role "${role}"`);
  }
  const allowed = new Set(roles);

  return (req, _res, next) => {
    if (!req.user) {
      throw ApiError.unauthorized("Authentication required");
    }
    if (!allowed.has(req.user.role)) {
      throw ApiError.forbidden("You do not have permission to perform this action");
    }
    next();
  };
}
