# Food Delivery Backend

Node.js 20+, Express 5, JavaScript ES Modules (no TypeScript).
Dependencies: express, zod, jsonwebtoken, dotenv, cors, @prisma/client@6, ioredis, bcrypt, bullmq.
Dev: nodemon, prisma@6. PostgreSQL (Supabase) via Prisma, Redis (Upstash, TLS) via ioredis.
Testing is done manually with Postman (no automated test suite).

Current state: **Step 3 done**, plus orders (create with idempotency, view, restaurant list, status changes) and a mock
payment webhook with mock refunds —
databases connected; authentication for CUSTOMER, ADMIN,
RESTAURANT and RIDER (access tokens, refresh tokens, Redis sessions, password reset);
profile routes for CUSTOMER and ADMIN.

## Commands

```bash
npm install            # install dependencies (also generates the Prisma client)
npm run dev            # start with nodemon (auto-restart)
npm start              # start normally
npm run create-admin   # create the first admin from ADMIN_EMAIL / ADMIN_PASSWORD in .env
npx prisma migrate deploy   # apply pending migrations (never resets data)
npx prisma generate         # regenerate the Prisma client after schema changes
node scripts/dispatch-race.js [--riders 20] [--orders 60]   # dispatch concurrency check (server running)
```

Database safety: never reset the database, drop data or run `prisma migrate reset` /
`db push --force-reset` without asking the user. If a migration wants a reset, stop and ask.

## Folder structure

```
prisma/
  schema.prisma          Customer, Admin, Restaurant, DeliveryBoy (one table each), Order, PaymentEvent
  migrations/            SQL migrations (applied with migrate deploy)
scripts/
  create-admin.js        one-off: create the first ADMIN account
src/
  config/
    env.js               validated environment config (dotenv + Zod)
    db.js                the one shared Prisma client
    redis.js             Redis connections: getRedisClient(name, url), one client per distinct URL;
                         getRedisSubscriber(name, url), a pub/sub connection of its own (never shared,
                         no automatic resubscribe: its owner resubscribes on "ready");
                         connectRedis / disconnectRedis handle all of them
    queue.js             BullMQ's own Redis connections (producer: fast-fail; worker: maxRetriesPerRequest null)
  queues/
    dispatch.queue.js    BullMQ queue "dispatch" (jobs below): enqueueDispatch(Many), enqueueOfferExpiry,
                         scheduleDispatchSweep, closeDispatchQueue. attempts 1, finished jobs deleted
  controllers/
    user.controller.js   CUSTOMER handlers: signup, login, refresh, logout, forgot/reset password, getMe, updateMe
    admin.controller.js  ADMIN handlers: the same set + listCustomers
    restaurant.controller.js  RESTAURANT handlers: signup, login, refresh, logout, forgot/reset password
    rider.controller.js  RIDER handlers: the same auth set
    order.controller.js  /api/orders handlers: createOrder, getOrder, updateOrderStatus,
                         trackOrder (SSE stream writing, slow-client handling)
    payment.controller.js /api/payments handler: paymentWebhook
    eval.controller.js   /api/eval handler: createActors (eval hook)
  models/
    user.model.js        Prisma queries for the customers table
    admin.model.js       Prisma queries for the admins table
    restaurant.model.js  Prisma queries for the restaurants table
    delivery-boy.model.js Prisma queries for the delivery_boys table (role RIDER)
    order.model.js       Prisma queries for the orders table (never returns requestHash/idempotencyKey,
                         except findOrderByCustomerAndKey -> requestHash, for the idempotency check);
                         runInTransaction, findOrderByIdForUpdate (row lock), updateOrderIfUnchanged
    payment-event.model.js Prisma queries for the payment_events table
    (user/restaurant/delivery-boy models also have createCustomers / createRestaurants /
    createDeliveryBoys: bulk createManyAndReturn for the eval hook)
  routes/
    user.routes.js       /api/users  (CUSTOMER)
    admin.routes.js      /api/admin  (ADMIN)
    restaurant.routes.js /api/restaurants (RESTAURANT)
    rider.routes.js      /api/riders (RIDER)
    order.routes.js      /api/orders
    payment.routes.js    /api/payments (signed webhook, no user login)
    eval.routes.js       /api/eval (mounted only when EVAL_HOOKS_ENABLED=true, no login)
  services/
    auth.service.js      shared signup, login, refresh, logout, forgot/reset password (role passed in)
    user.service.js      role -> model map (accountModel), profile read/update, customer list
    order.service.js     order creation (server total, idempotency), view access, restaurant list,
                         status changes (locked transaction)
    order-status.rules.js ALL status transition rules: who may move which status to which (403/409),
                         the PAID requirement for ACCEPTED, the timestamp column per status
    payment.service.js   payment webhook handling, mock full refund (createMockRefund)
    location.service.js  rider location ping, isRiderOnline, removeStaleRiders, listNearbyRiders (admin)
    dispatch.service.js  createOfferForOrder(orderId, radiusKm): offer a READY order to one rider
    offer.service.js     rider offers: listOffers, acceptOffer, rejectOffer
    support.service.js   read-only order facts: getOrderSupportFacts(orderId) (support chatbot),
                         listOrderDelays() (admin); 1 SQL query + 1 Redis pipeline for any count
    order-delay.rules.js ALL delay rules + limits (getDelayReason, first match wins), pure
    tracking.service.js  live tracking: access check, status event, publishOrderStatus / publishRiderPing
                         (never throw, not awaited), openOrderTracking (one tracker per stream),
                         closeAllTracking (shutdown), trackingStats (counts, no route)
  jobs/
    rider-cleanup.job.js every 10 s removes offline riders; started/stopped by server.js
    dispatch.worker.js   BullMQ worker (same process, concurrency 5, drainDelay 30 s) for all three
                         dispatch job types; registers the sweep; started/closed by server.js
    token.service.js     JWT, session, refresh/reset token logic (storage via auth.store)
    eval.service.js      eval hook: bulk test accounts + normal sessions + rider start locations
  stores/
    store.utils.js       shared Redis helpers: namespacedKey, withRedis (-> 503), assertExecOk
    auth.store.js        the ONLY code touching auth:* keys (sessions, reset tokens)
    location.store.js    the ONLY code touching riders:* keys (saveRiderLocation, isRiderOnline,
                         removeStaleRiders Lua script, findNearestRiders, RIDER_ONLINE_WINDOW_MS)
    tracking.store.js    the ONLY code using tracking:* pub/sub channels (order + rider channels)
  middlewares/
    auth.middleware.js     authenticate, requireRole(...roles), requireSelf(param) (param = own id, else 403)
    validate.middleware.js validate({ body, params, query, headers }) -> req.validated
    error.middleware.js    notFoundHandler, errorHandler
    webhook.middleware.js  verifyPaymentSignature (HMAC-SHA256 of "<t>." + req.rawBody, 5-minute window)
  validators/
    auth.validator.js    signup/login/refresh/forgot/reset schemas, email/password/name rules
    user.validator.js    profile update and list-query schemas
    order.validator.js   Idempotency-Key header, create-order body, order id, restaurant list query,
                         status-change body
    payment.validator.js payment webhook body
    eval.validator.js    eval hook body (counts 0–500, near, rider_capacity 1–10)
    offer.validator.js   rider offer params (:id, :offerId UUIDs)
    location.validator.js rider location body (lat ±85.05, lng ±180, JSON numbers only);
                         nearby-riders query (strict decimal strings, no coercion)
  utils/
    ApiError.js          ApiError class + helpers
    ApiResponse.js       ApiResponse class for success responses
    eta.js               pure: haversineKm, travelMinutes (x1.3 road factor, 20 km/h), calculateEtaMinutes
  app.js                 builds the Express app (does not listen)
  server.js              connects Postgres, then Redis, starts HTTP, graceful shutdown
```

## Architecture and request flow

```
Routes -> Middlewares -> Controllers -> Services -> Models -> PostgreSQL
                                           \-> Stores -> Redis
```

| Layer       | Responsibility                                                         |
|-------------|------------------------------------------------------------------------|
| Routes      | Define endpoints; wire middlewares to controllers. No logic.           |
| Middlewares | Authentication, authorization, request validation, error handling.     |
| Controllers | Read `req.validated` / `req.user`, call a service, send `ApiResponse`. |
| Services    | Business logic. Throw `ApiError`. Know nothing about `req`/`res`.      |
| Models      | Prisma queries only, one file per account table. No business rules. Never return `passwordHash` except the `find...WithPasswordByEmail` functions (login only). |
| Stores      | Redis reads/writes only, one file per data module, each with its own key namespace. No business rules (token creation, hashing, TTL choices stay in services). |
| Validators  | Reusable Zod schemas used with `validate()`.                           |
| Config      | env, Prisma client, Redis connections.                                 |

Each layer only calls the layer directly below it. Do not mix responsibilities.

Order in `app.js`: CORS -> `express.json` (captures `req.rawBody`) -> `/api/users`, `/api/admin`,
`/api/restaurants`, `/api/riders`, `/api/orders`, `/api/payments`, `/api/eval` (only if
`EVAL_HOOKS_ENABLED`) -> 404 handler -> error handler (always last).

Startup (`server.js`): connect PostgreSQL (exit on failure) -> connect Redis (on failure warn,
keep retrying in background) -> start rider cleanup job -> start dispatch worker -> listen.
SIGINT/SIGTERM refuse new tracking streams (503) and end open ones (`closeAllTracking`), close HTTP, stop the cleanup job, close the dispatch worker (waits for running
jobs) and queue, then close Prisma and Redis.

Dispatch jobs (queue `dispatch`, all safe to run twice; every add happens after a commit):
- `dispatch-order` `{orderId, step}`, jobId `dispatch-<orderId>`: ONE per order, so there is
  never a second retry chain (adding while one is waiting/delayed/running is ignored). Added
  on READY, after a reject, after an expiry, and by the sweep; a new job starts at step 0.
  Radius by step: 5, 8, then 12 km forever. No rider -> the same job is re-delayed 3 s with
  step + 1 (`moveToDelayed` + `DelayedError`). Any other result ends it (offered, assigned,
  cancelled, not READY). A thrown error ends it too; the sweep re-queues the order.
- `expire-offer` `{offerId}`, jobId `expire-<offerId>`, delay 30 s, added after an offer is
  created: lock order; order not READY (e.g. cancelled) -> nothing at all. Else
  PENDING -> EXPIRED only if expiresAt <= now() (DB time), then a new
  dispatch (5 km). The missed rider is skipped for 2 minutes.
- `sweep-orders`, BullMQ job scheduler `dispatch-sweep`, every 10 s (one per interval across
  instances): READY orders with no rider and no unexpired PENDING offer (max 500) are added
  with `addBulk` under their usual jobId, so existing chains are untouched. Not logged.
- If adding a job fails (Redis down), the error is logged and the request still succeeds;
  the sweep picks the order up later.
- Cost: an order with no rider is searched every ~3-4 s forever (DB + Redis), which counts
  against the Upstash command limit.

## Where data lives

- **PostgreSQL** (permanent): one table per account type, same columns —
  `customers` and `admins`: id (uuid), name, email (unique per table, lowercase),
  passwordHash (bcrypt, 12 rounds), createdAt, updatedAt. There is no role column: the table
  is the role, and services add `role` to API responses. The same email may exist as both a
  customer and an admin; they are separate accounts with separate passwords.
  `restaurants` (RESTAURANT) adds phone, address, lat, lng (double), description?, isActive.
  `delivery_boys` (RIDER, Prisma model `DeliveryBoy`) adds phone, vehicleNumber?,
  capacity (int, default 2), isActive. isActive defaults to true.
- `orders` (model `Order`): customerId, restaurantId, riderId? (FKs, ON DELETE RESTRICT),
  status (enum `OrderStatus`: PLACED, ACCEPTED, READY, PICKED_UP, DELIVERED, CANCELLED;
  default PLACED), paymentStatus (enum `PaymentStatus`: PENDING, PAID, REFUNDED; default
  PENDING), items (JSONB), total (int, paise), pickup/delivery address + lat/lng (copied onto
  the order), idempotencyKey + requestHash (unique per `(customerId, idempotencyKey)`),
  acceptedAt/readyAt/pickedUpAt/deliveredAt/cancelledAt (nullable). Indexes:
  `(restaurantId, status)`, `(riderId, status)`, `status`, `paymentStatus`; the unique index
  covers customerId.
- `payment_events` (model `PaymentEvent`): id = the provider's event id (text primary key, so a
  repeated webhook cannot be stored twice), orderId (FK, RESTRICT, indexed), type, amount (paise).
  Types: `payment.succeeded` (from the webhook) and `refund` (mock; id `refund:<orderId>`, so at
  most one refund per order). Webhook event ids may not contain `:`.
- Connections: the app uses the transaction pooler (no session features: no advisory locks,
  LISTEN/NOTIFY or session-level SET; row locks only inside transactions). Every transaction
  goes through `runInTransaction` (order.model.js): maxWait 10 s, timeout 15 s. The dispatch
  worker runs at most 5 jobs at once, leaving pool connections for HTTP requests.
- Migrations are additive: generate SQL with `prisma migrate diff --from-schema-datasource
  ... --to-schema-datamodel ... --script`, review it, save it as a new migration folder, then
  `migrate deploy`. Avoid `migrate dev` (it can offer a reset).
- **Redis** (temporary): sessions, refresh-token hashes, reset-token hashes (all expire);
  rider latest location + last-seen time (`riders:*`, removed by the cleanup job when offline).
- Never put passwords, password hashes, or raw refresh/reset tokens in Redis.

## Route groups

Each group has its own controller (`user.controller.js`, `admin.controller.js`) that defines
its handlers and passes its role to the shared `auth.service.js` / `user.service.js`. Those
services pick the right model with `accountModel(role)`. A new account type = a model file,
one entry in `ACCOUNT_MODELS` (user.service.js, with `checksActive`), a controller and routes.

`/api/restaurants` (RESTAURANT) and `/api/riders` (RIDER) have the six auth routes
(signup, login, refresh, logout, forgot/reset password), same responses as `/api/users`, no
`/me`. `/api/riders` also has POST `/:id/location` (below). Signup is public and returns tokens; restaurant body `{name, email, password, phone,
address, lat, lng, description?}`, rider body `{name, email, password, phone, vehicleNumber?}`.
`/api/restaurants` also has GET `/me/orders` (RESTAURANT): its own orders, newest first,
`?status=&page=&limit=` (limit ≤ 100), 200 `{orders, pagination}`.

| Route                         | `/api/users` (CUSTOMER)           | `/api/admin` (ADMIN)                  |
|-------------------------------|-----------------------------------|---------------------------------------|
| POST `/signup`                | public; 201 `{user, accessToken, refreshToken}` | ADMIN login required; 201 `{user}` |
| POST `/login`                 | public; 200 `{user, accessToken, refreshToken}` | same, ADMIN accounts only |
| POST `/refresh`               | public; body `{refreshToken}`; 200 `{accessToken, refreshToken}` | same |
| POST `/logout`                | login with group role; 204        | same                                  |
| POST `/forgot-password`       | public; body `{email}`; always same 200 message | same            |
| POST `/reset-password`        | public; body `{resetToken, newPassword}`; 200 | same              |
| GET / PATCH `/me`             | CUSTOMER; PATCH `{name}` only     | ADMIN; PATCH `{name}` only            |
| GET `/users?page=&limit=`     | —                                 | ADMIN; customers, paginated (limit ≤ 100) |
| GET `/riders/nearby?lat=&lng=&radiusKm=` | —                      | ADMIN; online riders nearby (below) |
| GET `/orders/delays`          | —                                 | ADMIN; delay counts + late orders (below) |

Rules:
- signup always sets the group's role; any `role` in the body is ignored. Duplicate email -> 409
  (enforced by the unique index, so simultaneous requests are safe). Customer signup checks
  Redis first so no account is created that cannot log in.
- signup never sets id, role, isActive or capacity from the body (Zod strips them, and each
  model's create() picks only its own columns).
- login: looks only in the group's table. Wrong email, wrong password, or an account from
  another table all give the same 401 message. For RESTAURANT/RIDER, a correct password on an
  inactive account -> 403 "Account is disabled".
- Phone: 10–15 digits, optional leading +, spaces/dashes/brackets removed. lat −90..90,
  lng −180..180 (JSON numbers).
- Passwords: 8–72 **bytes** (bcrypt limit). Emails trimmed + lowercased.

### Orders (`/api/orders`)

- POST `/` — CUSTOMER. Header `Idempotency-Key` (1–255 visible ASCII) required, else 400.
  Body `{restaurantId, items: [{name, quantity, unitPrice}], deliveryAddress, deliveryLat,
  deliveryLng}`. Any other field (total, status, pickup*, ...) is stripped. There is no menu
  table yet, so unit prices come from the client; the server always computes
  `lineTotal = quantity × unitPrice` and `total` (cap 100,000,000 paise) and never reads a
  client total. Pickup address/lat/lng are copied from the restaurant row. Unknown restaurant
  -> 404, inactive -> 409. New order -> 201 with the order object itself (no `order` wrapper).
- Idempotency: `requestHash` = SHA-256 of the validated body in a fixed key order (JSON key
  order does not matter). The existing (customerId, key) order is looked up first: same hash
  -> 200 with the original order object + header `Idempotent-Replayed: true`; different hash -> 409.
  Simultaneous requests: the unique index rejects the loser's insert (P2002); it re-reads the
  winner and answers the same way. Keys are per customer.
- GET `/:id` — the order's customer, its restaurant, its assigned rider, or any admin.
  Anyone else gets 404 (same as a missing order, so ids cannot be probed). 200 with the order object.
- POST `/:id/status` — any logged-in role. Body `{status}`. Rules live only in
  `services/order-status.rules.js`:

  | Role | From | To |
  |---|---|---|
  | RESTAURANT (own) | PLACED (only if paymentStatus PAID) | ACCEPTED |
  | RESTAURANT (own) | ACCEPTED | READY |
  | RIDER (assigned) | READY | PICKED_UP |
  | RIDER (assigned) | PICKED_UP | DELIVERED |
  | CUSTOMER (own) | PLACED (paid or unpaid) | CANCELLED |
  | RESTAURANT (own) | PLACED, ACCEPTED | CANCELLED |
  | ADMIN | PLACED, ACCEPTED, READY | CANCELLED |

  Missing order 404. Role that can never set the status, or not the user's own order -> 403
  (riders can never cancel). Wrong current status, target PLACED, or ACCEPTED while unpaid -> 409.
  CANCELLED and DELIVERED are final. One transaction: `SELECT ... FOR UPDATE` on the order row,
  check the rules, then `UPDATE ... WHERE id AND status = <current> AND paymentStatus = <current>`
  setting the status and its timestamp (acceptedAt/readyAt/pickedUpAt/deliveredAt/cancelledAt).
  Cancelling also sets the order's PENDING delivery offer to CANCELLED in the same transaction
  (after the order lock), so it can no longer be accepted (409) and leaves the rider's list.
  Cancelling a PAID order also inserts one mock full refund and sets paymentStatus REFUNDED;
  a PENDING order is cancelled with no refund. 200 with the order object (cancellation included).
- Payment: a new order is PLACED + PENDING and waits there until payment succeeds.

### Live tracking (`GET /api/orders/:id/track`, Server-Sent Events)

- CUSTOMER (own order) or ADMIN. Login with the normal `Authorization` header only (no token
  in the URL). Before the stream starts, errors are the normal JSON: 401, 403 (restaurant or
  rider role), 404 (missing order, or another customer's: same as GET `/:id`), 400 bad id,
  503 Redis down or server shutting down.
- Order of work: access check (1 query) -> subscribe to the order's channel -> headers
  `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`,
  `Connection: keep-alive`, `X-Accel-Buffering: no`, flushed at once -> `retry: 3000` ->
  the current status (read AFTER subscribing, so no change is missed) -> one event per change.
  A comment line `: keep-alive` every 15 s.
- `event: status`, `data: {order_id, status, rider: {id, name, vehicle_number} | null,
  eta_minutes, updated_at}`. eta_minutes from `calculateEtaMinutes` with the rider's Redis
  position; null with no rider (or no position, or a status without an ETA). ETA lookup failure
  -> null (logged), not an error.
- Sent on every status change (order.service.js `updateOrderStatus`, cancellation included)
  and when a rider accepts (offer.service.js, not on a repeated accept). A stream only sends an
  event that is further along than its last one (status order; READY with a rider counts after
  READY without), so duplicates and late arrivals are dropped.
- DELIVERED / CANCELLED: that event, then the server closes the stream. Already finished on
  connect: the one event, then close (no subscription).
- Redis pub/sub, channel `tracking:order:<orderId>`, message = the event JSON. Published with
  the shared REDIS_URL client only after the commit, not awaited; a failure is logged and the
  request still succeeds. Received on ONE subscriber connection per server ("tracking
  subscriber", own connection, separate from the normal client and BullMQ). The server
  subscribes to an order when its first stream opens and unsubscribes when its last one
  closes; a customer disconnect removes its listener. After the subscriber reconnects, each
  watched order is read once and its current status sent (events published meanwhile are lost).
- No database connection is held while a stream is open (single queries only).
- `event: location`, `data: {order_id, status, rider_id, lat, lng, eta_minutes, updated_at}`,
  only while a rider is assigned and the status is READY or PICKED_UP. Sent on every ping of
  that rider; on connect (after the first status event) and right after an accept while
  connected, the rider's last known position if they are online (Redis GEOPOS, rounded to
  ~1 m; live pings are exact). updated_at = the ping's server time. Older pings are dropped.
- ETA: `calculateEtaMinutes` only. The stream keeps the order's pickup/delivery points from its
  first read; every location event uses the stream's current status (READY: rider ->
  restaurant -> customer; PICKED_UP: rider -> customer). A status change recalculates the
  status event's ETA from the latest ping the stream has. Two orders on one rider: each
  stream computes its own order's ETA from the same ping.
- Pings: POST `/api/riders/:id/location` saves to Redis, then publishes `{lat, lng, time}` to
  `tracking:rider:<riderId>` (not awaited, failure logged; no PostgreSQL; response unchanged).
  Every ping is 2 Redis commands, even when nobody is watching.
- Each stream listens to its order's channel and, once a rider is assigned, that rider's
  channel; one subscription per channel per server, dropped when its last listener leaves.
  After a subscriber reconnect, rider channels get the rider's last known position as well.
- `event: rider_offline`, `data: {order_id, rider_id, last_seen_at}` (ISO, or null when Redis
  no longer has it), while READY / PICKED_UP with a rider. Each stream has one timer, restarted
  by every ping, firing `RIDER_ONLINE_WINDOW_MS` (60 s, location.store.js) after the ping; it
  then checks Redis (a ping may have been missed): online -> that location, else rider_offline
  ONCE. Rider already offline on connect or on an accept while connected -> rider_offline right
  after the status event. A new ping -> a normal location event, and the rider can be reported
  offline again later. While offline, status events carry `eta_minutes: null` (the publisher
  also gives null ETA for an offline rider: no old ETA shown as current).
- Slow client (controller): `res.write()` returning false marks the stream congested until
  `drain`. Meanwhile only the newest location event is held (older ones dropped) and
  keep-alives are skipped; status and rider_offline events are always written and discard a
  held location (it is older). A response `error` ends that stream only.
- Cleanup: customer disconnect or a final status stops the tracker: its channel listeners,
  offline timer and keep-alive interval; unused channels are unsubscribed. Any error inside
  one tracker is logged and ends that stream only.
- Subscriber reconnect: automatic resubscribe is off; on `ready` the service subscribes again
  (one SUBSCRIBE) to exactly the channels with listeners (a channel whose unsubscribe failed
  while down is dropped), then sends each watched order its current status and each watched
  rider's latest ping if online (offline is left to the stream timers).
- Shutdown: `closeAllTracking()` refuses new streams (503) and ends every open one before the
  HTTP server closes.
- `PUBSUB NUMSUB` from another connection is not reliable on Upstash; check subscriptions
  in-process (`trackingStats()`, the subscriber's channel set).

### Payments (`/api/payments`)

- POST `/webhook` — no login; header `X-Payment-Signature: t=<unix seconds>,v1=<hex
  HMAC-SHA256 of "<t>.<raw body>">` with `PAYMENT_WEBHOOK_SECRET` (secret unset -> 503).
  Missing/malformed header, missing or non-numeric t, or wrong signature -> 401. Then the time:
  t more than `WEBHOOK_TOLERANCE_MS` (5 min, webhook.middleware.js) before or after the server
  time -> 401, nothing changes. t is inside the signed text, so it cannot be edited. Body
  `{id, type: "payment.succeeded", orderId, amount}`. One transaction with the order row locked:
  same event id again -> 200 `duplicate: true`, nothing changes; event id used for another
  order -> 409; amount ≠ order total -> 409; paymentStatus not PENDING -> 409; order CANCELLED
  -> payment stored + mock full refund + REFUNDED; otherwise payment stored + PAID (status stays
  PLACED). 200 `{received, duplicate, order}`. No real payment or refund provider.
- `validate()` also accepts `headers` (lowercase keys) -> `req.validated.headers`.

### Eval test hook (`POST /api/eval/actors`)

- Mounted in app.js only when `EVAL_HOOKS_ENABLED` is exactly `"true"`; otherwise the route does
  not exist (normal 404). The server refuses to start with it on when `NODE_ENV=production`.
  No JWT.
- Body `{riders, restaurants, customers, near: {lat, lng}, rider_capacity}`: counts are JSON
  integers 0–500 (default 0); `near` uses the location-ping lat/lng rules (default New Delhi
  28.6139, 77.2090); `rider_capacity` 1–10 (default 2). Invalid -> 400.
- One random password hashed once and shared (never returned/logged). Emails
  `eval-<random batch>-<kind>-<n>@eval.test`, unique per call. One bulk INSERT per table
  (`createManyAndReturn`). Restaurants and riders get a random point within 2 km of `near`
  (and a fake phone). Tokens: the normal `createSession` (Redis session + JWT), 50 in parallel
  at a time; no special case anywhere. Riders' start locations via `saveRiderLocation`, so they
  start online and go offline after 60 s like anyone else.
- 200, no wrapper: `{riders: [{id, token, capacity}], restaurants: [{id, token}],
  customers: [{id, token}]}`. If Redis fails after the insert, the accounts stay in PostgreSQL
  without sessions (503).

## Tokens and sessions (`token.service.js`)

- Every signup (customer) and every login creates a new session with a random `sessionId`
  (UUID), so one account can be logged in on several devices.
- **Access token**: JWT, HS256 only, `{ id, role, sessionId }`, lifetime `ACCESS_TOKEN_MINUTES`.
- **Refresh token**: not a JWT. `<sessionId>.<32 random bytes base64url>`. Only its SHA-256 is stored.
- **authenticate**: Bearer header -> verify JWT -> ONE Redis `HMGET` confirming the session
  exists and matches `id` + `role` -> `req.user = { id, role, sessionId }`. Never queries
  PostgreSQL. Ended session -> 401. Redis down -> 503.
- **requireRole(...roles)**: after `authenticate`. No user -> 401, wrong role -> 403.
- **Refresh**: (1) Redis `HMGET`: session exists and matches the route's role (wrong role ->
  401, session untouched); (2) PostgreSQL `findById` in the role's table: account gone ->
  session deleted, 401; (3) one Lua script compares the stored hash and saves the new one
  atomically and restarts the session TTL. Old/wrong token for an existing session -> session
  deleted, 401 (reuse detection). Every failure is the same 401. For roles with
  `checksActive` (RESTAURANT, RIDER), an inactive account in step 2 -> session deleted, 401.
  Customers/admins have no isActive column.
- `authenticate` does not read isActive (Redis only): whatever deactivates an account must
  also call `deleteAllSessions(userId)` so its access tokens stop working at once.
- **PostgreSQL is the only source of truth for accounts.** Never cache profiles, emails or
  password hashes in Redis; signup, login and refresh read/write accounts in PostgreSQL.
- **Logout**: deletes the current session (both its tokens stop working).
- **Reset token**: 32 random bytes base64url; only its SHA-256 in Redis for 15 minutes, linked to
  userId + role. A newer request replaces the older token. Consumed with `GETDEL` (works once).
  Reset saves the new password hash, then deletes all of the account's sessions.
  No email service yet: only when `env.IS_DEVELOPMENT` (NODE_ENV explicitly `development`,
  not the defaulted `env.NODE_ENV`) the token is printed to the server console; otherwise only
  "email not configured" is logged. Never returned in an API response.

### Rider location (`POST /api/riders/:id/location`)

- RIDER only; `:id` must be the token's rider id (`requireSelf`), else 403. Body `{lat, lng}`:
  JSON numbers only (strings, null, missing -> 400, no coercion); lat −85.05..85.05 (Redis GEO
  limit), lng −180..180. Other fields (e.g. a client timestamp) are stripped.
- Redis only, never PostgreSQL. One MULTI: `GEOADD riders:geo <lng> <lat> <riderId>` and
  `ZADD riders:lastseen <server Date.now() ms> <riderId>`. Latest value only, no history.
  Every EXEC result is checked; aborted EXEC, a missing result or an error -> 503 (never 200).
  Redis does not roll back a MULTI, so a failed pair may leave one write applied.
- 200 `{ok: true}`. After saving, the ping is published for live tracking (below).

### Rider offers (`/api/riders/:id/offers...`)

RIDER, own `:id` only (`requireSelf`, else 403). Ids must be UUIDs (400). All expiry checks
use database time. Locks always order row, then rider row (same as dispatch: no deadlocks).
- GET `/:id/offers` -> 200 exactly `{offers: [{offer_id, order_id}]}`: PENDING and expiresAt > now().
- POST `/:id/offers/:offerId/accept` -> one transaction: lock order, lock rider, re-read the
  offer. Already ACCEPTED by this rider (order.riderId = rider) -> 200 again (repeat).
  EXPIRED, or PENDING past expiresAt -> 409 `OFFER_EXPIRED`; REJECTED/CANCELLED -> 409;
  order not READY or has a rider -> 409; rider activeOrders >= capacity -> 409. Otherwise offer
  ACCEPTED (+ respondedAt) and order.riderId set together; status stays READY. 200 with the order object
  (a repeated accept too), no `order` wrapper.
- POST `/:id/offers/:offerId/reject` -> lock order; PENDING -> REJECTED (+ respondedAt);
  already REJECTED -> 200 again; EXPIRED -> 409 `OFFER_EXPIRED`; ACCEPTED/CANCELLED -> 409.
  After commit, a new dispatch job from 5 km (jobId `dispatch-<orderId>`); dispatch skips this
  rider for 2 minutes. 200 `{offer_id, order_id, status}`.
- Unknown offer -> 404; another rider's offer -> 403 (checked before the transaction).

### Order support facts and delays

`getOrderSupportFacts(orderId)` (support.service.js, no route yet; 404 if missing) ->
`{order_id, status, payment_status, rider_assigned, rider_distance_km, eta_minutes, is_late,
delay_reason, minutes_in_current_stage}`. Read-only.
- Elapsed times use database time (`now()` from the same query); paid time = first
  `payment.succeeded` event; rider assigned time = the ACCEPTED offer's respondedAt.
- Rider position/last ping from Redis (GEOPOS + ZMSCORE in one pipeline); online = ping < 60 s.
- rider_distance_km: straight line to the next stop (restaurant while READY, customer once
  PICKED_UP), 2 decimals; null otherwise or without a rider location.
- eta_minutes (`calculateEtaMinutes`, utils/eta.js): READY with rider = rider->restaurant +
  restaurant->customer + 2 min; PICKED_UP = rider->customer; distance x1.3 at 20 km/h, rounded
  up, min 1; null without a rider location or in other statuses.
- delay_reason (order-delay.rules.js, first match): PAYMENT_PENDING (PLACED unpaid > 5 min),
  RESTAURANT_NOT_ACCEPTED (PLACED, paid > 5 min ago), KITCHEN_DELAY (ACCEPTED > 20 min),
  NO_RIDER_AVAILABLE (READY no rider > 2 min), RIDER_OFFLINE (READY/PICKED_UP with rider, no
  ping for 60 s), RIDER_LATE_TO_PICKUP (READY, assigned > 10 min ago), DELIVERY_DELAY
  (PICKED_UP longer than expected restaurant->customer time + 10 min), else NOT_LATE
  (also every finished order). is_late = reason != NOT_LATE.
- GET `/api/admin/orders/delays` (ADMIN): unfinished orders only (max 1000, oldest first) ->
  200 `{counts: {<every reason>: n}, late_orders: [facts, longest in stage first],
  checked_orders, truncated}`. One SQL query + one Redis call in total. Redis down -> 503.

### Nearest riders

- `findNearestRiders({lat, lng, radiusKm, limit?, excludeIds?})` (location.store.js, for dispatch
  later) -> `[{riderId, distanceKm, lastSeenAt}]`, nearest first. `GEOSEARCH riders:geo
  FROMLONLAT <lng> <lat> BYRADIUS <r> km ASC WITHDIST` (no COUNT), then ONE `ZMSCORE
  riders:lastseen` for all found riders; drops offline (no last-seen or ≥ 60 s, checked here, not
  via the cleanup job) and excluded riders, THEN applies `limit`. [] when nobody. No capacity or
  isActive check (dispatch will do that).
- GET `/api/admin/riders/nearby` — ADMIN. `lat` (±85.05), `lng` (±180) required; `radiusKm`
  optional, default 5, > 0, ≤ 20. Plain decimal strings only: missing, empty, `abc`, `1e3`,
  repeated keys -> 400 (never coerced, so "" never becomes 0). 200 `{riders: [{riderId,
  distanceKm, secondsSinceLastPing}]}`, at most 100 (nearest). Redis only.

### Rider online/offline (no endpoint)

- Online = last ping in `riders:lastseen` less than `RIDER_ONLINE_WINDOW_MS` (60 000, in
  location.store.js, the only place this value lives) old, by server time. No entry -> offline.
  `isRiderOnline(riderId)` reads the score itself and never relies on the cleanup job.
  A new ping makes the rider online again.
- Cleanup job (`src/jobs/rider-cleanup.job.js`): every 10 s, one Lua script removes every rider
  with score <= now − 60 000 from `riders:lastseen` and `riders:geo` (batches of 500 inside the
  script). Atomic, so a ping cannot land mid-cleanup; safe with several server instances. Runs
  never overlap; errors are logged, never thrown; logs the count only when > 0. Started in
  `server.js` after the Redis connect attempt; stopped (waiting for a run in progress) on
  shutdown before Redis is closed. Scores and the cutoff both use the Node server clock.

### Redis keys (all expire)

| Key                              | Type   | Contents                          | TTL                  |
|----------------------------------|--------|-----------------------------------|----------------------|
| `auth:session:<sessionId>`       | hash   | `userId`, `role`, `refreshHash`   | `REFRESH_TOKEN_DAYS` (restarted on refresh) |
| `auth:user-sessions:<userId>`    | set    | the account's sessionIds          | `REFRESH_TOKEN_DAYS` |
| `auth:reset:<sha256(token)>`     | string | JSON `{ userId, role }`           | 15 min               |
| `auth:reset-user:<userId>`       | string | hash of the latest reset token    | 15 min               |

Location keys (no TTL; one entry per rider, overwritten on each ping; removed by the cleanup
job once the rider is offline):

| Key               | Type       | Member  | Value / score                 |
|-------------------|------------|---------|-------------------------------|
| `riders:geo`      | geo (zset) | riderId | position (lng, lat)           |
| `riders:lastseen` | sorted set | riderId | server time of last ping (ms) |

### Modular Redis

Each data module has its own store file in `src/stores/`, its own key namespace and its own
optional connection URL:

| Module | Store file      | Namespace | Connection                          |
|--------|-----------------|-----------|-------------------------------------|
| auth   | `auth.store.js` | `auth:`   | `AUTH_REDIS_URL`, else `REDIS_URL`  |
| location | `location.store.js` | `riders:` | `REDIS_URL`                   |
| tracking | `tracking.store.js` | `tracking:` (pub/sub: `order:<id>`, `rider:<id>`) | `REDIS_URL` to publish; its own subscriber connection to receive |

- Only a module's store reads or writes its namespace. Services call store functions, never
  the Redis client directly.
- `getRedisClient(name, url)` shares one connection between modules with the same URL, so a
  module can move to its own Redis server just by setting its env var.
- To add a module later (e.g. cart): `src/stores/cart.store.js` with
  `getRedisClient("cart", env.CART_REDIS_URL ?? env.REDIS_URL)` and `namespacedKey("cart")`,
  plus an optional `CART_REDIS_URL` in `env.js`. Wrap every call in `withRedis("<Service name>", ...)`.

Redis clients: TLS for `rediss://`, offline queue disabled, 2 s command timeout, reconnects
forever with backoff. `withRedis()` turns connection failures into a fast 503.

## Validation

- `validate({ body?, params?, query?, headers? })` with Zod schemas (header keys lowercase).
- Parsed data goes to `req.validated = { body, params, query, headers }` (unused parts are `{}`).
- Never overwrite `req.query` (read-only in Express 5). Controllers read `req.validated`.
- Failure -> 400 `BAD_REQUEST` with `details.issues: [{ source, path, message }]`.

## Error handling

- Middlewares and services `throw` an `ApiError`. They never send error responses.
  Helpers: `badRequest / unauthorized / forbidden / notFound / conflict / serviceUnavailable`.
- Express 5 forwards rejected promises automatically. **Do not** add an `asyncHandler`.
- Every error response looks like:

```json
{ "error": { "code": "ERROR_CODE", "message": "Error message", "details": {} } }
```

- `details` only when present. Never stack traces or internal messages.
- Unknown errors -> 500 `INTERNAL_SERVER_ERROR` (generic message, logged with `console.error`).
- Invalid JSON -> 400 `INVALID_JSON`. Unknown route -> 404 `NOT_FOUND`.
- Database unreachable (Prisma P1001 etc.) or Redis down -> 503 `SERVICE_UNAVAILABLE`.
- Never log passwords, password hashes, tokens, secrets, connection URLs, request headers or bodies.

## Success responses

```js
new ApiResponse(200, data).send(res);
new ApiResponse(201, data).send(res);
new ApiResponse(204, null).send(res);   // no body
```

Data is sent directly as JSON. No `{ success, data }` wrappers. Only 200, 201, 204.

## Environment configuration

Validated at startup in `src/config/env.js`; the process exits with a clear message if invalid.
Secret values are never printed. Import config with `import { env } from "./config/env.js"`;
do not read `process.env` elsewhere (except `scripts/create-admin.js` for ADMIN_*).

| Variable             | Rule                                   |
|----------------------|----------------------------------------|
| PORT                 | default `3000`                         |
| NODE_ENV             | `development` / `production` / `test`, default `development`. `env.IS_DEVELOPMENT` is true only when it is explicitly `development` |
| DATABASE_URL         | required. Supabase transaction pooler: port 6543, `?pgbouncer=true&connection_limit=10` |
| DIRECT_URL           | Supabase session connection (port 5432); used only by the Prisma CLI for migrations (`directUrl`) |
| REDIS_URL            | required (`rediss://` for TLS)         |
| AUTH_REDIS_URL       | optional; separate Redis for auth data, defaults to `REDIS_URL` |
| JWT_SECRET           | required, at least 32 chars            |
| ACCESS_TOKEN_MINUTES | default `90`                           |
| REFRESH_TOKEN_DAYS   | default `7`                            |
| CORS_ORIGIN          | default `http://localhost:5173`        |
| EVAL_HOOKS_ENABLED   | optional; eval hook on only when exactly `true`; startup fails if `true` with NODE_ENV=production |
| PAYMENT_WEBHOOK_SECRET | optional, at least 32 chars; HMAC key for `/api/payments/webhook` (unset -> 503) |
| ADMIN_NAME / ADMIN_EMAIL / ADMIN_PASSWORD | only for `npm run create-admin` |

`.env` is local only and git-ignored. `.env.example` holds placeholders only.

## Coding conventions

- ES Modules, always include the `.js` extension in relative imports.
- Named exports for middlewares, services and utilities; `app.js` and routers default-export.
- Keep functions small and plain. No classes except `ApiError` and `ApiResponse`.
- Do not add automated tests or testing libraries; endpoints are checked manually with Postman.
- Never add test-only or debug routes to `app.js`. The one exception is `/api/eval` (eval hook),
  mounted only when `EVAL_HOOKS_ENABLED=true` and never in production.

## Development rules

1. Only implement the step explicitly requested.
2. Do not build future features prematurely.
3. Verify behaviour (start the server, send real requests) before claiming something works.
4. Explain implementations in simple English.
5. Never commit `.env`.
6. Avoid unnecessary dependencies and abstractions.
7. Maintain the existing architecture when extending the project.
8. Never reset the database or delete data without asking.

## Not built yet

Email delivery, rate limiting, 
a real payment/refund provider, restaurant and food management (menu).
