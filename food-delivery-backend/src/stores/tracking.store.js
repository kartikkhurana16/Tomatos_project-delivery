import { env } from "../config/env.js";
import { getRedisClient, getRedisSubscriber } from "../config/redis.js";
import { namespacedKey, withRedis } from "./store.utils.js";



const SERVICE = "Tracking service";
const redis = getRedisClient("tracking", env.REDIS_URL);
const subscriber = getRedisSubscriber("tracking subscriber", env.REDIS_URL);
const channel = namespacedKey("tracking");

// Channels: tracking:order:<orderId> (status events) and tracking:rider:<riderId> (pings).
const KINDS = ["order", "rider"];
const channelFor = (kind, id) => channel(kind, id);

/** Publish one status event to the order's channel. Throws on a Redis error (the caller decides). */
export async function publishOrderEvent(orderId, event) {
  await redis.publish(channelFor("order", orderId), JSON.stringify(event));
}

/** Publish one ping { lat, lng, time } to the rider's channel. Throws on a Redis error. */
export async function publishRiderLocation(riderId, ping) {
  await redis.publish(channelFor("rider", riderId), JSON.stringify(ping));
}

/** Subscribe the shared connection to a channel (kind "order" or "rider"). Redis down -> 503. */
export function subscribeTo(kind, id) {
  return withRedis(SERVICE, () => subscriber.subscribe(channelFor(kind, id)));
}

/**
 * Subscribe again, in ONE command, to these channels ([{ kind, id }]) after a reconnect (the
 * connection does not do it by itself). Throws on a Redis error.
 */
export async function resubscribe(channels) {
  if (channels.length > 0) await subscriber.subscribe(...channels.map(({ kind, id }) => channelFor(kind, id)));
}

/** Unsubscribe the shared connection from a channel. Throws on a Redis error. */
export async function unsubscribeFrom(kind, id) {
  await subscriber.unsubscribe(channelFor(kind, id));
}

/** Call handler(kind, id, payload) for every message on any tracking channel. Register once. */
export function onTrackingMessage(handler) {
  subscriber.on("message", (name, message) => {
    const kind = KINDS.find((k) => name.startsWith(channelFor(k, "")));
    if (!kind) return;
    let payload;
    try {
      payload = JSON.parse(message);
    } catch {
      console.warn(`Ignoring a tracking message that is not JSON (${name})`);
      return;
    }
    handler(kind, name.slice(channelFor(kind, "").length), payload);
  });
}

/**
 * Call handler() every time the subscriber connection is ready again after it was lost.
 * Messages published while it was down were missed. Register once.
 */
export function onSubscriberReconnect(handler) {
  let readyBefore = false;
  subscriber.on("ready", () => {
    if (readyBefore) handler();
    readyBefore = true;
  });
}
