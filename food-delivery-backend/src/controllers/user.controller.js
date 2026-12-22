import { ApiResponse } from "../utils/ApiResponse.js";
import * as authService from "../services/auth.service.js";
import * as userService from "../services/user.service.js";

// Handlers for /api/users. Every handler works on CUSTOMER accounts (customers table).
const ROLE = "CUSTOMER";

// ---- Auth ----------------------------------------------------------------

/** POST /signup — public. Creates a customer and logs them in. */
export async function signup(req, res) {
  const result = await authService.signup(req.validated.body, ROLE, { issueTokens: true });
  new ApiResponse(201, result).send(res);
}

/** POST /login — public. */
export async function login(req, res) {
  const result = await authService.login(req.validated.body, ROLE);
  new ApiResponse(200, result).send(res);
}

/** POST /refresh — public. */
export async function refresh(req, res) {
  const tokens = await authService.refresh(req.validated.body.refreshToken, ROLE);
  new ApiResponse(200, tokens).send(res);
}

/** POST /logout — logged-in customer. Ends the current session. */
export async function logout(req, res) {
  await authService.logout(req.user);
  new ApiResponse(204, null).send(res);
}

/** POST /forgot-password — public. */
export async function forgotPassword(req, res) {
  const result = await authService.forgotPassword(req.validated.body.email, ROLE);
  new ApiResponse(200, result).send(res);
}

/** POST /reset-password — public. */
export async function resetPassword(req, res) {
  const result = await authService.resetPassword(req.validated.body, ROLE);
  new ApiResponse(200, result).send(res);
}

// ---- Profile -------------------------------------------------------------

/** GET /me */
export async function getMe(req, res) {
  const user = await userService.getProfile(ROLE, req.user.id);
  new ApiResponse(200, { user }).send(res);
}

/** PATCH /me — name only. */
export async function updateMe(req, res) {
  const user = await userService.updateName(ROLE, req.user.id, req.validated.body.name);
  new ApiResponse(200, { user }).send(res);
}
