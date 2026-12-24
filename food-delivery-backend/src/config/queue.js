import { Redis } from "ioredis";
import { env } from "./env.js";

/*
 * Redis connections for BullMQ, separate from the data-module clients in redis.js.
 * BullMQ needs different settings from those clients:
 * - the worker blocks on Redis waiting for jobs, so it needs maxRetriesPerRequest: null
 *   (BullMQ refuses a worker connection without it);
 * - the producer (Queue) keeps the fast-fail settings, so an HTTP request never waits on a
 *   slow Redis: adding a job fails within seconds instead.
 * Same REDIS_URL, own connections. Never log the URL: it contains the password.
 */

const tls = env.REDIS_URL.startsWith("rediss://") ? { tls: {} } : {};

export function createQueueConnection() {
  return new Redis(env.REDIS_URL, {
    ...tls,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 5_000,
    commandTimeout: 2_000,
    retryStrategy: (attempt) => Math.min(attempt * 500, 5_000),
  });
}

export function createWorkerConnection() {
  return new Redis(env.REDIS_URL, {
    ...tls,
    maxRetriesPerRequest: null,
    connectTimeout: 5_000,
    retryStrategy: (attempt) => Math.min(attempt * 500, 5_000),
  });
}
