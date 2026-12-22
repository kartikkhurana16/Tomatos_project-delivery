import express from "express";
import cors from "cors";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middlewares/error.middleware.js";
import userRoutes from "./routes/user.routes.js";
import adminRoutes from "./routes/admin.routes.js";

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

// 4. Unknown routes -> 404
app.use(notFoundHandler);

// 5. Centralized error handler (must be last)
app.use(errorHandler);

export default app;
