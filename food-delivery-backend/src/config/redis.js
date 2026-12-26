import { Redis } from "ioredis";

/*
 * Redis connections, one per distinct URL.
 *
 * Each data module (auth today; cart, orders, ... later) asks for a client with
 * getRedisClient(name, url). Modules that use the same URL share one connection;
 * a module given its own URL (e.g. AUTH_REDIS_URL) gets its own connection, so its
 * data can live on a separate Redis server without code changes.
 *
 * Client options:
 * - lazyConnect: server.js decides when to connect (connectRedis).
 * - enableOfflineQueue false + maxRetriesPerRequest 1 + commandTimeout: when Redis is
 *   down, commands fail within milliseconds instead of waiting in a queue.
 * - retryStrategy: keep reconnecting forever, backing off up to 5 seconds.
 *
 * Pub/sub subscribers (getRedisSubscriber) never share: a subscribed connection can run no
 * other commands, so each one is its own connection, created once per server and reused.
 */

const clientsByUrl = new Map(); // url -> { client, names: Set<string> }
const subscribersByName = new Map(); // name -> { client, names: Set<string> }

function createClient(url, label, extraOptions = {}) {
  const useTls = url.startsWith("rediss://");
  if (!useTls) {
    console.warn(`Warning: Redis URL for "${label}" does not use TLS (rediss://)`);
  }

  const client = new Redis(url, {
    ...(useTls ? { tls: {} } : {}),
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 5_000,
    commandTimeout: 2_000,
    retryStrategy: (attempt) => Math.min(attempt * 500, 5_000),
    ...extraOptions,
  });

  // Log state changes only (not every retry). Never log the URL: it contains the password.
  let wasReady = false;
  client.on("ready", () => {
    wasReady = true;
    console.log(`Redis connected (${label})`);
  });
  client.on("error", (err) => {
    if (wasReady) {
      wasReady = false;
      console.warn(`Redis connection lost (${label}: ${err.code ?? err.message}); reconnecting...`);
    }
  });

  return client;
}

/** The client for a data module. Same URL -> same shared connection. */
export function getRedisClient(name, url) {
  let entry = clientsByUrl.get(url);
  if (!entry) {
    entry = { client: createClient(url, name), names: new Set() };
    clientsByUrl.set(url, entry);
  }
  entry.names.add(name);
  return entry.client;
}

/**
 * A pub/sub subscriber connection: its own connection, separate from the data-module clients
 * (and from BullMQ's). One per name per server; the same name returns the same connection.
 * Automatic resubscribe is off: after a reconnect the connection is subscribed to nothing, and
 * its owner subscribes again to exactly the channels it still needs (on "ready").
 */
export function getRedisSubscriber(name, url) {
  let entry = subscribersByName.get(name);
  if (!entry) {
    entry = { client: createClient(url, name, { autoResubscribe: false }), names: new Set([name]) };
    subscribersByName.set(name, entry);
  }
  return entry.client;
}

const label = (entry) => [...entry.names].join(", ");
const allEntries = () => [...clientsByUrl.values(), ...subscribersByName.values()];

/** Connect every client created so far. Throws if any of them fails. */
export async function connectRedis() {
  const results = await Promise.allSettled(
    allEntries().map(async (entry) => {
      try {
        await entry.client.connect();
      } catch (err) {
        throw new Error(`${label(entry)}: ${err.message}`);
      }
    }),
  );
  const failed = results.filter((r) => r.status === "rejected").map((r) => r.reason.message);
  if (failed.length > 0) throw new Error(failed.join("; "));
}

export async function disconnectRedis() {
  await Promise.allSettled(
    allEntries().map(({ client }) =>
      client.status === "ready" ? client.quit() : client.disconnect(),
    ),
  );
}
