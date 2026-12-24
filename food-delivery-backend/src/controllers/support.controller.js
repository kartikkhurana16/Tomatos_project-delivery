import { ApiResponse } from "../utils/ApiResponse.js";
import * as supportAskService from "../services/support-ask.service.js";


/** POST /ask — CUSTOMER. 200 { answer, order_id, status, delay_reason } (no wrapper). */
export async function ask(req, res) {
  const result = await supportAskService.askSupport(req.user.id, req.validated.body);
  new ApiResponse(200, result).send(res);
}
