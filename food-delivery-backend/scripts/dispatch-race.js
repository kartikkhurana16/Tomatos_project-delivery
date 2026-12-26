/*
 * Dispatch concurrency check against the RUNNING API (npm run dev, EVAL_HOOKS_ENABLED=true).
 * Run: node scripts/dispatch-race.js [--riders 20] [--orders 60]
 *      (API_URL defaults to http://localhost:3000/api)
 *
 * - Riders (capacity 2) and paid orders; all orders set to READY at the same moment.
 * - Riders ping every 5 s, poll their offers, send every accept twice at the same moment, and
 *   deliver what they get (PICKED_UP -> DELIVERED) to free capacity.
 * - An admin (ADMIN_EMAIL / ADMIN_PASSWORD from the environment) cancels 5 READY orders while
 *   they are being dispatched.
 * - Results are read from PostgreSQL. Exit code 1 if an order has two ACCEPTED offers, a rider
 *   went over capacity (active orders + live pending offers), or an order is stuck.
 *
 * Robustness: a failed request never stops the run; it is recorded (method, URL, status,
 * error) and reported grouped at the end. Network errors and timeouts are retried up to 3
 * times; 4xx/5xx responses are never retried or hidden. The run stops after 5 minutes at
 * most; unfinished orders are reported as stuck. The report is always printed.
 *
 * Uses its own small database pool (2 connections) so it does not take the server's.
 * Needs PAYMENT_WEBHOOK_SECRET. Creates eval accounts and orders. Never prints secrets.
 */
import "dotenv/config";
import crypto from "node:crypto";

// ---- Settings ------------------------------------------------------------------------------
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  const value = i === -1 ? NaN : Number(process.argv[i + 1]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}
const API = process.env.API_URL ?? "http://localhost:3000/api";
const RIDERS = arg("riders", 20);
const ORDERS = arg("orders", 60);
const CAPACITY = 2;
const CANCELS = 5;
const PING_EVERY_MS = 5_000;
const POLL_EVERY_MS = 1_000;
const REQUEST_TIMEOUT_MS = 20_000;
const NETWORK_RETRIES = 3;
const RUN_LIMIT_MS = 5 * 60_000;
const NEAR = { lat: 20 + Math.random() * 5, lng: 50 + Math.random() * 5 }; // isolated test area

const startedAt = Date.now();
const deadline = startedAt + RUN_LIMIT_MS;
const timeLeft = () => deadline - Date.now();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- Own database pool (2 connections), set before the Prisma client is created ------------
const dbUrl = new URL(process.env.DATABASE_URL);
dbUrl.searchParams.set("connection_limit", "2");
process.env.DATABASE_URL = dbUrl.toString();
const { prisma, disconnectDatabase } = await import("../src/config/db.js");

// ---- Failure log -----------------------------------------------------------------------------
const failures = []; // { method, url, status, error }
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function recordFailure(method, url, status, error) {
  failures.push({ method, url, status, error });
}

/**
 * One HTTP call. Network errors and timeouts: retried up to NETWORK_RETRIES times.
 * 4xx/5xx: returned as is and recorded. Never throws: a request that never got an answer
 * returns { status: 0 }.
 */
async function call(method, path, { body, token, headers = {} } = {}) {
  const url = API + path;
  let lastError = "";
  for (let attempt = 0; attempt <= NETWORK_RETRIES; attempt++) {
    try {
      const res = await fetch(url, {
        method,
        headers: {
          "content-type": "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const json = await res.json().catch(() => null);
      if (res.status >= 400) {
        const e = json?.error;
        recordFailure(method, url, res.status, e ? `${e.code}: ${e.message}` : "no error body");
      }
      return { status: res.status, body: json };
    } catch (err) {
      lastError = err.name === "TimeoutError" ? `timeout after ${REQUEST_TIMEOUT_MS} ms` : `${err.name}: ${err.cause?.code ?? err.message}`;
    }
  }
  recordFailure(method, url, "NETWORK", `${lastError} (after ${NETWORK_RETRIES} retries)`);
  return { status: 0, body: null };
}

/** A database read for the report; retried up to 3 times. Returns null if it never worked. */
async function dbRead(what, fn) {
  let lastError = "";
  for (let attempt = 0; attempt <= 3; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err.message.split("\n").filter(Boolean).pop();
      await sleep(1_000);
    }
  }
  recordFailure("DB", what, "DB", lastError);
  return null;
}

async function inBatches(items, size, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  }
  return out;
}

/** Highest number of [start, end) intervals open at the same moment. */
function maxOverlap(intervals) {
  const points = [];
  for (const [start, end] of intervals) {
    if (end > start) points.push([start, 1], [end, -1]);
  }
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]); // an end before a start at the same time
  let open = 0;
  let max = 0;
  for (const [, delta] of points) {
    open += delta;
    max = Math.max(max, open);
  }
  return max;
}

const stats = (values) =>
  values.length
    ? { average: values.reduce((a, b) => a + b, 0) / values.length, slowest: Math.max(...values) }
    : null;
const seconds = (s) => (s === null ? "n/a" : `${s.toFixed(1)} seconds`);

// ---- The run ---------------------------------------------------------------------------------
const run = {
  orderIds: [], // orders created in this run
  readyMs: [], // READY response times
  readyOk: 0,
  cancelStatuses: [],
};

async function setup() {
  const { ADMIN_EMAIL, ADMIN_PASSWORD, PAYMENT_WEBHOOK_SECRET } = process.env;
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD || !PAYMENT_WEBHOOK_SECRET) {
    throw new Error("Set ADMIN_EMAIL, ADMIN_PASSWORD and PAYMENT_WEBHOOK_SECRET");
  }
  const login = await call("POST", "/admin/login", { body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  if (login.status !== 200) throw new Error(`Admin login failed (${login.status})`);
  const actors = await call("POST", "/eval/actors", {
    body: { riders: RIDERS, restaurants: 5, customers: 10, rider_capacity: CAPACITY, near: NEAR },
  });
  if (actors.status !== 200) throw new Error(`Eval actors failed (${actors.status})`);

  const orders = await inBatches([...Array(ORDERS).keys()], 10, async (i) => {
    const restaurant = actors.body.restaurants[i % actors.body.restaurants.length];
    const customer = actors.body.customers[i % actors.body.customers.length];
    const created = await call("POST", "/orders", {
      token: customer.token,
      headers: { "idempotency-key": crypto.randomUUID() },
      body: {
        restaurantId: restaurant.id,
        items: [{ name: "Race item", quantity: 1, unitPrice: 10000 }],
        deliveryAddress: "Race test",
        deliveryLat: NEAR.lat,
        deliveryLng: NEAR.lng,
      },
    });
    if (created.status !== 201) return null;
    const order = created.body.order;
    run.orderIds.push(order.id);
    const event = JSON.stringify({
      id: `evt_race_${crypto.randomUUID()}`,
      type: "payment.succeeded",
      orderId: order.id,
      amount: order.total,
    });
    const t = Math.floor(Date.now() / 1000);
    const v1 = crypto.createHmac("sha256", PAYMENT_WEBHOOK_SECRET).update(`${t}.${event}`).digest("hex");
    await call("POST", "/payments/webhook", { body: event, headers: { "x-payment-signature": `t=${t},v1=${v1}` } });
    await call("POST", `/orders/${order.id}/status`, { token: restaurant.token, body: { status: "ACCEPTED" } });
    return { id: order.id, restaurantToken: restaurant.token };
  });
  return { admin: login.body.accessToken, riders: actors.body.riders, orders: orders.filter(Boolean) };
}

async function race({ admin, riders, orders }) {
  let running = true;
  const ping = (r) => call("POST", `/riders/${r.id}/location`, { token: r.token, body: NEAR });
  await Promise.all(riders.map(ping));
  const pinger = setInterval(() => riders.forEach(ping), PING_EVERY_MS);

  async function deliver(rider, orderId) {
    const up = await call("POST", `/orders/${orderId}/status`, { token: rider.token, body: { status: "PICKED_UP" } });
    if (up.status !== 200) return; // e.g. cancelled by the admin meanwhile (recorded)
    await call("POST", `/orders/${orderId}/status`, { token: rider.token, body: { status: "DELIVERED" } });
  }

  async function riderLoop(rider) {
    const handled = new Set();
    while (running) {
      const list = await call("GET", `/riders/${rider.id}/offers`, { token: rider.token });
      for (const offer of list.body?.offers ?? []) {
        if (!running) break;
        if (handled.has(offer.offer_id)) continue;
        handled.add(offer.offer_id);
        const path = `/riders/${rider.id}/offers/${offer.offer_id}/accept`;
        const [a, b] = await Promise.all([
          call("POST", path, { token: rider.token }),
          call("POST", path, { token: rider.token }),
        ]);
        if (a.status === 200 || b.status === 200) await deliver(rider, offer.order_id);
      }
      await sleep(POLL_EVERY_MS);
    }
  }

  // All READY at the same moment.
  const ready = await Promise.all(
    orders.map(async (o) => {
      const t = Date.now();
      const res = await call("POST", `/orders/${o.id}/status`, { token: o.restaurantToken, body: { status: "READY" } });
      if (res.status === 200) run.readyMs.push(Date.now() - t);
      return { id: o.id, ok: res.status === 200 };
    }),
  );
  run.readyOk = ready.filter((r) => r.ok).length;
  const loops = riders.map(riderLoop);

  // Admin cancels 5 READY orders while dispatch is running.
  await sleep(1_500);
  const toCancel = ready.filter((r) => r.ok).slice(0, CANCELS);
  const cancels = await Promise.all(
    toCancel.map((r) => call("POST", `/orders/${r.id}/status`, { token: admin, body: { status: "CANCELLED" } })),
  );
  run.cancelStatuses = cancels.map((c) => c.status);

  // Wait until every order is finished, or the 5-minute limit.
  while (timeLeft() > 0) {
    const open = await dbRead("count unfinished orders", () =>
      prisma.order.count({
        where: { id: { in: run.orderIds }, status: { notIn: ["DELIVERED", "CANCELLED"] } },
      }),
    );
    if (open === 0) break;
    await sleep(Math.min(2_000, Math.max(0, timeLeft())));
  }
  running = false;
  clearInterval(pinger);
  await Promise.all(loops);
}

// ---- Report (always printed) -----------------------------------------------------------------
async function report(runError) {
  const lines = [];
  let passed = !runError;
  const dbTime = await dbRead("read database clock", async () => {
    const t0 = Date.now();
    const [{ dbNow }] = await prisma.$queryRaw`SELECT now() AS "dbNow"`;
    return new Date(dbNow).getTime() - (t0 + Date.now()) / 2; // database clock - app clock
  });
  const skewMs = dbTime ?? 0;
  const toDb = (date) => (date ? date.getTime() + skewMs : null);

  const finalOrders = await dbRead("read orders", () =>
    prisma.order.findMany({
      where: { id: { in: run.orderIds } },
      select: { id: true, status: true, riderId: true, readyAt: true, deliveredAt: true, cancelledAt: true },
    }),
  );
  const offers = await dbRead("read offers", () =>
    prisma.deliveryOffer.findMany({
      where: { orderId: { in: run.orderIds } },
      select: { orderId: true, riderId: true, status: true, offeredAt: true, expiresAt: true, respondedAt: true },
    }),
  );

  const ready = stats(run.readyMs.map((ms) => ms / 1000));
  if (!finalOrders || !offers) {
    passed = false;
    lines.push("Results: could not be read from the database (see failures below)");
  } else {
    const byId = new Map(finalOrders.map((o) => [o.id, o]));
    const delivered = finalOrders.filter((o) => o.status === "DELIVERED").length;
    const cancelled = finalOrders.filter((o) => o.status === "CANCELLED").length;
    const stuckOrders = finalOrders.filter((o) => o.status !== "DELIVERED" && o.status !== "CANCELLED");
    const stuck = stuckOrders.length + (ORDERS - finalOrders.length); // never created also counts

    const acceptedPerOrder = new Map();
    for (const f of offers) {
      if (f.status === "ACCEPTED") acceptedPerOrder.set(f.orderId, (acceptedPerOrder.get(f.orderId) ?? 0) + 1);
    }
    const twoRiders = [...acceptedPerOrder.values()].filter((n) => n > 1).length;

    // Per rider: active [accepted, delivered/cancelled) and live pending [offered, answered/expired).
    const end = Date.now() + skewMs;
    const active = new Map();
    const load = new Map();
    for (const f of offers) {
      if (!active.has(f.riderId)) {
        active.set(f.riderId, []);
        load.set(f.riderId, []);
      }
      const order = byId.get(f.orderId);
      let pendingEnd = f.expiresAt.getTime();
      if (f.respondedAt) pendingEnd = Math.min(pendingEnd, f.respondedAt.getTime());
      if (f.status === "CANCELLED" && order.cancelledAt) pendingEnd = Math.min(pendingEnd, toDb(order.cancelledAt));
      load.get(f.riderId).push([f.offeredAt.getTime(), pendingEnd]);
      if (f.status === "ACCEPTED") {
        const interval = [f.respondedAt.getTime(), toDb(order.deliveredAt) ?? toDb(order.cancelledAt) ?? end];
        active.get(f.riderId).push(interval);
        load.get(f.riderId).push(interval);
      }
    }
    const mostActive = Math.max(0, ...[...active.values()].map(maxOverlap));
    const mostLoad = Math.max(0, ...[...load.values()].map(maxOverlap));

    const firstOffer = new Map();
    for (const f of offers) {
      const t = f.offeredAt.getTime();
      if (!firstOffer.has(f.orderId) || t < firstOffer.get(f.orderId)) firstOffer.set(f.orderId, t);
    }
    const toOffer = stats(
      finalOrders
        .filter((o) => o.readyAt && firstOffer.has(o.id))
        .map((o) => Math.max(0, firstOffer.get(o.id) - toDb(o.readyAt)) / 1000),
    );

    if (twoRiders > 0 || mostActive > CAPACITY || mostLoad > CAPACITY || stuck > 0) passed = false;
    lines.push(
      `Delivered: ${delivered}`,
      `Cancelled: ${cancelled}`,
      `Stuck: ${stuck}${stuckOrders.length ? ` (${[...new Set(stuckOrders.map((o) => o.status))].join(", ")})` : ""}`,
      `Orders given to two riders: ${twoRiders}`,
      `Most orders held by one rider: ${mostActive}`,
      `Most orders + live offers held by one rider: ${mostLoad} (capacity ${CAPACITY})`,
      `Average time to first offer: ${seconds(toOffer?.average ?? null)}`,
      `Slowest time to first offer: ${seconds(toOffer?.slowest ?? null)}`,
    );
  }
  lines.push(
    `READY requests: ${run.readyOk}/${run.orderIds.length} succeeded`,
    `Average READY response time: ${seconds(ready?.average ?? null)}`,
    `Slowest READY response time: ${seconds(ready?.slowest ?? null)}`,
    `Admin cancel responses: ${run.cancelStatuses.join(", ") || "none"}`,
    `Run time: ${((Date.now() - startedAt) / 1000).toFixed(0)} s${timeLeft() <= 0 ? " (stopped at the 5-minute limit)" : ""}`,
  );
  if (runError) lines.push(`Run error: ${runError.message}`);

  // Failed requests grouped by status and error (ids replaced by :id).
  const groups = new Map();
  for (const f of failures) {
    const key = `${f.status} ${f.error}`;
    const g = groups.get(key) ?? { count: 0, example: `${f.method} ${f.url.replace(API, "").replace(UUID_RE, ":id")}` };
    g.count += 1;
    groups.set(key, g);
  }
  lines.push(`Failed requests: ${failures.length}`);
  for (const [key, g] of [...groups].sort((a, b) => b[1].count - a[1].count)) {
    lines.push(`  ${g.count} x ${key}   (e.g. ${g.example})`);
  }

  lines.push(passed ? "PASSED" : "FAILED");
  console.log(`\n=== ${RIDERS} riders, ${ORDERS} orders ===`);
  console.log(lines.join("\n"));
  return passed ? 0 : 1;
}

let runError = null;
try {
  console.log(`Setting up ${RIDERS} riders and ${ORDERS} paid orders...`);
  const actors = await setup();
  console.log(`Setup done (${actors.orders.length} orders ACCEPTED). Going READY...`);
  await race(actors);
} catch (err) {
  runError = err;
}
let code = 1;
try {
  code = await report(runError);
} catch (err) {
  console.log(`Report error: ${err.message}\nFAILED`);
}
await disconnectDatabase().catch(() => {});
process.exit(code);
