import { ApiResponse } from "../utils/ApiResponse.js";
import * as paymentService from "../services/payment.service.js";

// Handlers for /api/payments.

/** POST /webhook — signed by the (mock) payment provider. A repeated event returns 200 again. */
export async function paymentWebhook(req, res) {
  const { order, duplicate } = await paymentService.handlePaymentSucceeded(req.validated.body);
  new ApiResponse(200, { received: true, duplicate, order }).send(res);
}
