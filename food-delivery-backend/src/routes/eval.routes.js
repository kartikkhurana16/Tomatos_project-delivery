import { Router } from "express";
import { validate } from "../middlewares/validate.middleware.js";
import * as evalController from "../controllers/eval.controller.js";
import { createActorsSchema } from "../validators/eval.validator.js";

// Mounted at /api/eval only when EVAL_HOOKS_ENABLED is exactly "true" (app.js). No JWT.
const router = Router();

router.post("/actors", validate({ body: createActorsSchema }), evalController.createActors);

export default router;
