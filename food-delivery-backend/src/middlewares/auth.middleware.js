import { ApiError } from "../utils/ApiError.js";
import { ROLES, verifyAccessToken, isSessionActive } from "../services/token.service.js";

/**
 * Read the Bearer token, verify the JWT, then confirm with ONE Redis call that the
 * session still exists and belongs to this account. Never touches PostgreSQL.
 * Sets req.user = { id, role, sessionId }.
 * 401: missing/malformed/invalid/expired token or ended session. 503: Redis down.
 */
export async function authenticate(req, _res, next) {
  const header = req.get("authorization");
  if (!header) {
    throw ApiError.unauthorized("Missing Authorization header");
  }

  const parts = header.trim().split(/\s+/);
  if (parts.length !== 2 || !/^Bearer$/i.test(parts[0])) {
    throw ApiError.unauthorized("Malformed Authorization header");
  }

  const claims = verifyAccessToken(parts[1]);

  if (!(await isSessionActive(claims))) {
    throw ApiError.unauthorized("Session has ended, please log in again");
  }

  req.user = { id: claims.id, role: claims.role, sessionId: claims.sessionId };
  next();
}

/**
 * Allow only the listed roles. Must run after `authenticate`.
 * No user -> 401, wrong role -> 403.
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

/**
 * The route parameter `param` must be the logged-in user's own id, otherwise 403.
 * Must run after `authenticate`. Ids are compared case-insensitively (UUIDs).
 *
 * Usage: requireSelf("id")  ->  /api/riders/:id/location only for that rider
 */
export function requireSelf(param, message = "You can only update your own location") {
  return (req, _res, next) => {
    if (!req.user) {
      throw ApiError.unauthorized("Authentication required");
    }
    const value = req.params[param];
    if (typeof value !== "string" || value.toLowerCase() !== req.user.id.toLowerCase()) {
      throw ApiError.forbidden(message);
    }
    next();
  };
}
