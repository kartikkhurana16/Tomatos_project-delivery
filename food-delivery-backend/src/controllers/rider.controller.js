import { ApiResponse } from "../utils/ApiResponse.js";
import * as authService from "../services/auth.service.js";
import * as locationService from "../services/location.service.js";
import * as offerService from "../services/offer.service.js";

// Handlers for /api/riders. Every handler works on RIDER accounts (delivery_boys table).
const ROLE = "RIDER";

/** POST /signup — public. Creates a delivery-boy account and logs it in. */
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

/** POST /logout — logged-in delivery boy. Ends the current session. */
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

/** POST /:id/location — logged-in rider, own id only (403 otherwise). Redis only. */
export async function updateLocation(req, res) {
  await locationService.updateRiderLocation(req.user.id, req.validated.body);
  new ApiResponse(200, { ok: true }).send(res);
}

/** GET /:id/offers — own id only. Unexpired PENDING offers. */
export async function listOffers(req, res) {
  new ApiResponse(200, await offerService.listOffers(req.user.id)).send(res);
}

/** POST /:id/offers/:offerId/accept — own id only. 200 with the order object itself (no wrapper). */
export async function acceptOffer(req, res) {
  const { order } = await offerService.acceptOffer(req.user.id, req.validated.params.offerId);
  new ApiResponse(200, order).send(res);
}

/** POST /:id/offers/:offerId/reject — own id only. 200 { offer_id, order_id, status }. */
export async function rejectOffer(req, res) {
  const result = await offerService.rejectOffer(req.user.id, req.validated.params.offerId);
  new ApiResponse(200, result).send(res);
}
