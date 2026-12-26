import express from "express";
import cors from "cors";
import swaggerUi from "swagger-ui-express";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middlewares/error.middleware.js";
import userRoutes from "./routes/user.routes.js";
import adminRoutes from "./routes/admin.routes.js";
import restaurantRoutes from "./routes/restaurant.routes.js";
import riderRoutes from "./routes/rider.routes.js";
import orderRoutes from "./routes/order.routes.js";
import paymentRoutes from "./routes/payment.routes.js";
import supportRoutes from "./routes/support.routes.js";
import evalRoutes from "./routes/eval.routes.js";
import { openApiDocument } from "./docs/openapi.js";

const app = express();

app.disable("x-powered-by");

// 1. CORS
app.use(cors({ origin: env.CORS_ORIGIN }));

// 2. JSON body parsing, with the original bytes kept in req.rawBody
app.use(
  express.json({
    limit: "100kb",
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

// 3. API routes
app.use("/api/users", userRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/restaurants", restaurantRoutes);
app.use("/api/riders", riderRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/support", supportRoutes);
// Eval test hook: mounted only when EVAL_HOOKS_ENABLED is exactly "true" (never in production).
// When off, the route does not exist and the normal 404 handler answers.
if (env.EVAL_HOOKS_ENABLED) app.use("/api/eval", evalRoutes);

// API docs: public, also in production. Raw OpenAPI 3 JSON and a readable page (Swagger UI).
// The page is served at /docs itself (200, no redirect to /docs/), so its asset links are made
// absolute; the assets and swagger-ui-init.js come from /docs/*.
const docsPage = swaggerUi
  .generateHTML(openApiDocument, { customSiteTitle: "Food Delivery API docs" })
  .replaceAll('="./', '="/docs/');
app.get("/openapi.json", (_req, res) => res.json(openApiDocument));
app.get(["/docs", "/docs/index.html"], (_req, res) => res.type("html").send(docsPage));
app.use("/docs", swaggerUi.serveWithOptions({ redirect: false }));

// 4. Unknown routes -> 404
app.use(notFoundHandler);

// 5. Centralized error handler (must be last)
app.use(errorHandler);

export default app;
