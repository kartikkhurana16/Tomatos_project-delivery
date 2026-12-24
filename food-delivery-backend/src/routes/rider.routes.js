import { Router } from "express";
import { authenticate, requireRole, requireSelf } from "../middlewares/auth.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import * as riderController from "../controllers/rider.controller.js";
import * as authSchemas from "../validators/auth.validator.js";
import { riderLocationSchema } from "../validators/location.validator.js";
import { riderOfferParamsSchema } from "../validators/offer.validator.js";

// Mounted at /api/riders. RIDER accounts only.
const riderOnly = [authenticate, requireRole("RIDER")];
const ownOffers = [...riderOnly, requireSelf("id", "You can only access your own offers")];
const router = Router();

router.post("/signup", validate({ body: authSchemas.riderSignupSchema }), riderController.signup);
router.post("/login", validate({ body: authSchemas.loginSchema }), riderController.login);
router.post("/refresh", validate({ body: authSchemas.refreshSchema }), riderController.refresh);
router.post("/logout", ...riderOnly, riderController.logout);
router.post("/forgot-password", validate({ body: authSchemas.forgotPasswordSchema }), riderController.forgotPassword);
router.post("/reset-password", validate({ body: authSchemas.resetPasswordSchema }), riderController.resetPassword);

// Location ping: Redis only. :id must be the rider in the token (403).
router.post("/:id/location", ...riderOnly, requireSelf("id"), validate({ body: riderLocationSchema }), riderController.updateLocation);

// Delivery offers: own id only (403). Accept/reject: lock order (then rider), database time.
router.get("/:id/offers", ...ownOffers, riderController.listOffers);
router.post("/:id/offers/:offerId/accept", ...ownOffers, validate({ params: riderOfferParamsSchema }), riderController.acceptOffer);
router.post("/:id/offers/:offerId/reject", ...ownOffers, validate({ params: riderOfferParamsSchema }), riderController.rejectOffer);

export default router;
