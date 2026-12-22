import { ApiResponse } from "../utils/ApiResponse.js";
import * as authService from "../services/auth.service.js";
import * as orderService from "../services/order.service.js";

// Handlers for /api/restaurants. Every handler works on RESTAURANT accounts (restaurants table).
const ROLE = "RESTAURANT";

/** POST /signup — public. Creates a restaurant account and logs it in. */
export async function signup(req, res) {
  const result = await authService.signup(req.validated.body, ROLE, { issueTokens: true });
  new ApiResponse(201, result).send(res);
}

/** POST /login — public. Inactive accounts get 403. */
export async function login(req, res) {
  const result = await authService.login(req.validated.body, ROLE);
  new ApiResponse(200, result).send(res);
}

/** POST /refresh — public. Inactive accounts: session deleted, 401. */
export async function refresh(req, res) {
  const tokens = await authService.refresh(req.validated.body.refreshToken, ROLE);
  new ApiResponse(200, tokens).send(res);
}

/** POST /logout — logged-in restaurant. Ends the current session. */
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

/** GET /me/orders — logged-in restaurant. Its own orders, newest first; optional ?status=. */
export async function listMyOrders(req, res) {
  const result = await orderService.listRestaurantOrders(req.user.id, req.validated.query);
  new ApiResponse(200, result).send(res);
}
