import express from "express";
import cors from "cors";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./utils/ApiError.js";

const app = express();

app.disable("x-powered-by");

// 1. CORS
app.use(cors({ origin: env.CORS_ORIGIN }));

// 2 + 3. JSON body parsing, with the original bytes kept in req.rawBody
app.use(
  express.json({
    limit: "100kb",
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }),
);

// ---------------------------------------------------------------------------
// 4. API ROUTES GO HERE
//    e.g. app.use("/api/v1/orders", ordersRoutes);
// ---------------------------------------------------------------------------

// 5. Unknown routes -> 404
app.use(notFoundHandler);

// 6. Centralized error handler (must be last)
app.use(errorHandler);

export default app;
