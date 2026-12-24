import { ApiResponse } from "../utils/ApiResponse.js";
import * as authService from "../services/auth.service.js";
import * as userService from "../services/user.service.js";
import * as locationService from "../services/location.service.js";
import * as supportService from "../services/support.service.js";

// Handlers for /api/admin. Every handler works on ADMIN accounts (admins table).
const ROLE = "ADMIN";

// ---- Auth ----------------------------------------------------------------

/** POST /signup — logged-in admin only. Creates another admin; no tokens returned. */
export async function signup(req, res) {
  const result = await authService.signup(req.validated.body, ROLE, { issueTokens: false });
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

/** POST /logout — logged-in admin. Ends the current session. */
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

// ---- Customers -----------------------------------------------------------

/** GET /users?page=&limit= — paginated customer list. */
export async function listCustomers(req, res) {
  const result = await userService.listCustomers(req.validated.query);
  new ApiResponse(200, result).send(res);
}

/** GET /riders/nearby?lat=&lng=&radiusKm= — online riders near a point, nearest first. Redis only. */
export async function listNearbyRiders(req, res) {
  const result = await locationService.listNearbyRiders(req.validated.query);
  new ApiResponse(200, result).send(res);
}

// ---- Orders --------------------------------------------------------------

/** GET /orders/delays — unfinished orders: counts by delay reason + the late ones. */
export async function listOrderDelays(req, res) {
  const result = await supportService.listOrderDelays();
  new ApiResponse(200, result).send(res);
}
