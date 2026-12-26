import { env } from "../config/env.js";
import { getRedisClient, getRedisSubscriber } from "../config/redis.js";
import { namespacedKey, withRedis } from "./store.utils.js";



const SERVICE = "Tracking service";
const redis = getRedisClient("tracking", env.REDIS_URL);
const subscriber = getRedisSubscriber("tracking subscriber", env.REDIS_URL);
const channel = namespacedKey("tracking");

const orderChannel = (orderId) => channel("order", orderId);
const ORDER_CHANNEL_PREFIX = orderChannel("");

/** Publish one event to the order's channel. Throws on a Redis error (the caller decides). */
export async function publishOrderEvent(orderId, event) {
  await redis.publish(orderChannel(orderId), JSON.stringify(event));
}

/** Subscribe the shared connection to an order's channel. Redis down -> 503. */
export function subscribeToOrder(orderId) {
  return withRedis(SERVICE, () => subscriber.subscribe(orderChannel(orderId)));
}

/** Unsubscribe the shared connection from an order's channel. Throws on a Redis error. */
export async function unsubscribeFromOrder(orderId) {
  await subscriber.unsubscribe(orderChannel(orderId));
}

/** Call handler(orderId, event) for every message on any order channel. Register once. */
export function onOrderEvent(handler) {
  subscriber.on("message", (name, message) => {
    if (!name.startsWith(ORDER_CHANNEL_PREFIX)) return;
    let event;
    try {
      event = JSON.parse(message);
    } catch {
      console.warn(`Ignoring a tracking message that is not JSON (${name})`);
      return;
    }
    handler(name.slice(ORDER_CHANNEL_PREFIX.length), event);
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
