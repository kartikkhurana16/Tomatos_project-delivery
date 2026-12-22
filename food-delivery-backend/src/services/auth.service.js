import bcrypt from "bcrypt";
import { ApiError } from "../utils/ApiError.js";
import { env } from "../config/env.js";
import { accountModel, isAccountDisabled, withRole } from "./user.service.js";
import * as tokenService from "./token.service.js";

/*
 * Shared auth logic for every account type. Each function receives the role
 * (CUSTOMER, ADMIN, later RIDER/RESTAURANT) and uses that role's model/table.
 */

const BCRYPT_ROUNDS = 12;
const INVALID_LOGIN = "Invalid email or password";
const ACCOUNT_DISABLED = "Account is disabled";
const FORGOT_PASSWORD_MESSAGE =
  "If an account with that email exists, a password reset link has been sent";

// Compared against when the email is unknown, so response time does not reveal it.
const DUMMY_HASH = bcrypt.hashSync("timing-safe-dummy-password", BCRYPT_ROUNDS);

export function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

/**
 * Create an account in the role's table.
 * `fields` is the validated signup body (minus password); each model's create()
 * picks only its own columns, so id/role/isActive/capacity can never be set here.
 * issueTokens: true -> also start a session (public self-signup).
 */
export async function signup({ password, ...fields }, role, { issueTokens }) {
  const model = accountModel(role);

  if (issueTokens) {
    await tokenService.assertRedisAvailable();
  }

  const passwordHash = await hashPassword(password);

  let account;
  try {
    account = withRole(await model.create({ ...fields, passwordHash }), role);
  } catch (err) {
    // The unique index makes this safe even for two simultaneous requests.
    if (model.isUniqueViolation(err)) {
      throw ApiError.conflict("An account with this email already exists");
    }
    throw err;
  }

  if (!issueTokens) return { user: account };

  const tokens = await tokenService.createSession(account);
  return { user: account, ...tokens };
}

/** Only accounts in the role's table can log in through that role's routes. */
export async function login({ email, password }, role) {
  const found = await accountModel(role).findWithPasswordByEmail(email);

  const passwordMatches = await bcrypt.compare(password, found?.passwordHash ?? DUMMY_HASH);
  if (!found || !passwordMatches) {
    throw ApiError.unauthorized(INVALID_LOGIN);
  }
  // Checked only after a correct password, so it does not reveal which emails exist.
  if (isAccountDisabled(role, found)) {
    throw ApiError.forbidden(ACCOUNT_DISABLED);
  }

  // eslint-disable-next-line no-unused-vars
  const { passwordHash, ...account } = found;
  const user = withRole(account, role);
  const tokens = await tokenService.createSession(user);
  return { user, ...tokens };
}

/**
 * 1. Redis: the session exists and belongs to this role.
 * 2. PostgreSQL: the account still exists in the role's table (source of truth) and,
 *    for roles with isActive (RESTAURANT, RIDER), is active. Otherwise delete the session, 401.
 * 3. Redis: verify and rotate the refresh-token hash, issue new tokens.
 */
export async function refresh(refreshToken, role) {
  const session = await tokenService.findRefreshSession(refreshToken, role);

  const account = await accountModel(role).findById(session.userId);
  if (!account || isAccountDisabled(role, account)) {
    await tokenService.deleteSession(session.userId, session.sessionId);
    throw tokenService.invalidRefreshTokenError();
  }

  return tokenService.rotateRefreshToken(refreshToken, session, role);
}

export function logout({ id, sessionId }) {
  return tokenService.deleteSession(id, sessionId);
}

export async function forgotPassword(email, role) {
  const account = await accountModel(role).findByEmail(email);

  if (account) {
    const resetToken = await tokenService.createResetToken({ id: account.id, role });
    // No email service yet. Print the token only when NODE_ENV is explicitly "development".
    if (env.IS_DEVELOPMENT) {
      console.log(`[dev] Password reset token for ${role} ${account.email}: ${resetToken}`);
    } else {
      console.warn("Password reset requested, but no email service is configured");
    }
  }

  return { message: FORGOT_PASSWORD_MESSAGE };
}

export async function resetPassword({ resetToken, newPassword }, role) {
  const invalid = () => ApiError.badRequest("Invalid or expired reset token");
  const model = accountModel(role);

  const entry = await tokenService.consumeResetToken(resetToken);
  if (!entry || entry.role !== role) throw invalid();

  const account = await model.findById(entry.userId);
  if (!account) throw invalid();

  await model.updatePasswordHash(account.id, await hashPassword(newPassword));
  await tokenService.deleteAllSessions(account.id);

  return { message: "Password has been reset. Please log in again." };
}
