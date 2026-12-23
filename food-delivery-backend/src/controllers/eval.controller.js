import { ApiResponse } from "../utils/ApiResponse.js";
import * as evalService from "../services/eval.service.js";

// Handlers for /api/eval (only mounted when EVAL_HOOKS_ENABLED is "true").

/** POST /actors — no login. 200 { riders, restaurants, customers }, no wrapper. */
export async function createActors(req, res) {
  const result = await evalService.createActors(req.validated.body);
  new ApiResponse(200, result).send(res);
}
