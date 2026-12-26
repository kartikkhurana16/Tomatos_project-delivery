import http from "node:http";
import app from "./app.js";
import { env } from "./config/env.js";
import { connectDatabase, disconnectDatabase } from "./config/db.js";
import { connectRedis, disconnectRedis } from "./config/redis.js";
import { startRiderCleanupJob, stopRiderCleanupJob } from "./jobs/rider-cleanup.job.js";
import { startDispatchWorker, stopDispatchWorker } from "./jobs/dispatch.worker.js";
import { closeDispatchQueue } from "./queues/dispatch.queue.js";
import { closeAllTracking } from "./services/tracking.service.js";

const SHUTDOWN_TIMEOUT_MS = 10_000;

const server = http.createServer(app);

async function start() {
  // 1. PostgreSQL is required: exit if it is unreachable.
  try {
    await connectDatabase();
    console.log("PostgreSQL connected");
  } catch (err) {
    console.error(`Failed to connect to PostgreSQL: ${err.errorCode ?? err.code ?? err.name}`);
    process.exit(1);
  }

  // 2. Redis: warn and keep going. The client keeps retrying in the background;
  //    auth routes return 503 until it is back.
  try {
    await connectRedis();
  } catch (err) {
    console.warn(`Redis is not reachable yet (${err.message}); retrying in the background`);
  }

  // 3. Background jobs. Started even if Redis is not up yet: each run logs its error and the
  //    next run tries again.
  startRiderCleanupJob();
  startDispatchWorker(); // BullMQ, own Redis connections; reconnects by itself

  // 4. HTTP server.
  server.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      console.error(`Port ${env.PORT} is already in use`);
    } else {
      console.error("Failed to start server:", err.message);
    }
    process.exit(1);
  });

  server.listen(env.PORT, () => {
    console.log(`Server listening on port ${env.PORT} (${env.NODE_ENV})`);
  });
}

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down`);

  // Force exit if something hangs.
  setTimeout(() => {
    console.error("Shutdown timed out, forcing exit");
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();

  try {
    if (server.listening) {
      closeAllTracking(); // refuse new streams (503), end open ones: they would keep the server open
      const closed = new Promise((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      server.closeIdleConnections();
      await closed;
      console.log("HTTP server closed");
    }
    await stopRiderCleanupJob(); // before Redis closes, so a run in progress can finish
    await stopDispatchWorker(); // waits for dispatch jobs in progress
    await closeDispatchQueue();
    await Promise.allSettled([disconnectDatabase(), disconnectRedis()]);
    console.log("Database and Redis connections closed");
    process.exit(0);
  } catch (err) {
    console.error("Error during shutdown:", err.message);
    process.exit(1);
  }
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

start();
