import http from "node:http";
import app from "./app.js";
import { env } from "./config/env.js";

const SHUTDOWN_TIMEOUT_MS = 10_000;

const server = http.createServer(app);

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

let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down`);

  // Force exit if open connections keep the server from closing in time.
  setTimeout(() => {
    console.error("Shutdown timed out, forcing exit");
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();

  server.close((err) => {
    if (err) {
      console.error("Error during shutdown:", err.message);
      process.exit(1);
    }
    console.log("Server closed");
    process.exit(0);
  });
  server.closeIdleConnections();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
