# Food Delivery Backend

A backend for a food delivery service. Customers place and track orders, restaurants accept and
prepare them, riders receive delivery offers and send their location, and admins watch for
delays. It includes a signed (mock) payment webhook, live tracking over Server-Sent Events and
an AI support endpoint.

- **Live URL:** `<add the live URL here>`
- **API docs:** [`/docs`](http://localhost:3000/docs) (readable page) · [`/openapi.json`](http://localhost:3000/openapi.json) (OpenAPI 3)

Node.js 20+, Express 5, PostgreSQL (Prisma), Redis (ioredis), BullMQ. The code is in
[`food-delivery-backend/`](food-delivery-backend/).

## Architecture

```mermaid
flowchart LR
  C[Clients: customer, restaurant, rider, admin] -->|HTTP + Bearer token| API
  C <-.->|SSE: GET /api/orders/:id/track| API
  P[Payment provider] -->|signed webhook| API
  subgraph Server process
    API[Express API]
    W[Dispatch worker - BullMQ]
    J[Rider cleanup job - every 10 s]
  end
  API -->|orders, accounts, offers, payments| PG[(PostgreSQL)]
  API -->|sessions, rider locations, pub/sub| R[(Redis)]
  API -->|add dispatch jobs| Q[BullMQ queue 'dispatch' in Redis]
  Q --> W
  W --> PG
  W -->|nearest online riders| R
  J --> R
  R -->|status and location messages| API
```

- The API, the dispatch worker and the cleanup job run in the same Node process (`npm start`).
- PostgreSQL is the source of truth. Redis holds sessions, rider positions, the BullMQ queue and
  the tracking pub/sub channels.
- Live tracking: after a change is saved, the API publishes to a Redis channel; every server
  receives it on one shared subscriber connection and writes it to its open SSE streams.

## Setup

```bash
cd food-delivery-backend
npm install                    # also generates the Prisma client
cp .env.example .env           # then fill in the values
npx prisma migrate deploy      # apply the migrations
npm run create-admin           # create the first admin from ADMIN_* in .env
npm start                      # or: npm run dev (auto-restart)
```

Environment variables (see `.env.example`):

| Required | Optional |
|---|---|
| `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET` | `PORT`, `NODE_ENV`, `CORS_ORIGIN`, `DIRECT_URL` (migrations), `AUTH_REDIS_URL`, `ACCESS_TOKEN_MINUTES`, `REFRESH_TOKEN_DAYS`, `PAYMENT_WEBHOOK_SECRET`, `EVAL_HOOKS_ENABLED`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `ADMIN_NAME` / `ADMIN_EMAIL` / `ADMIN_PASSWORD` (only for `create-admin`) |

Without `PAYMENT_WEBHOOK_SECRET` the webhook answers 503. Without the Gemini variables, AI
support answers from a fixed template. `EVAL_HOOKS_ENABLED=true` is refused when
`NODE_ENV=production`.

## API overview

Full details, request bodies and examples are at `/docs`.

| Group | Routes |
|---|---|
| `/api/users` (customer) | signup, login, refresh, logout, forgot / reset password, GET / PATCH `/me` |
| `/api/admin` (admin) | the same auth routes (signup needs an admin login), GET / PATCH `/me`, GET `/users` (customers, paginated), GET `/riders/nearby`, GET `/orders/delays` |
| `/api/restaurants` (restaurant) | the auth routes, GET `/me/orders` (own orders, newest first, `?status=&page=&limit=`) |
| `/api/riders` (rider) | the auth routes, POST `/:id/location`, GET `/:id/offers`, POST `/:id/offers/:offerId/accept` and `/reject` |
| `/api/orders` | POST `/` (customer), GET `/:id`, POST `/:id/status`, GET `/:id/track` (SSE) |
| `/api/payments` | POST `/webhook` (signed, no login) |
| `/api/support` | POST `/ask` (customer) |
| `/api/eval` | POST `/actors`: creates test accounts with tokens. Only exists when `EVAL_HOOKS_ENABLED=true` |

## Accounts and login

- Four roles: CUSTOMER, RESTAURANT, RIDER and ADMIN, each with its own table and its own
  routes. Signup always sets the role of its route group. Only an admin can create another admin
  (the first one comes from `npm run create-admin`).
- **Access token:** a JWT (HS256) holding the user id, role and session id, valid
  `ACCESS_TOKEN_MINUTES` (default 90). Every request also checks in Redis that the session
  still exists, so logout takes effect at once. Each login is a new session, so several devices
  can be logged in at the same time.
- **Refresh token:** a random token, not a JWT, valid `REFRESH_TOKEN_DAYS` (default 7). Only its
  SHA-256 hash is stored. Each refresh returns a new pair. Reusing an old refresh token ends the
  session (reuse detection).
- **Password reset:** forgot-password always returns the same message, so it does not reveal
  which emails exist. The reset token lasts 15 minutes and works once. A reset ends all of the
  account's sessions. With no email service, the token is only printed to the server console
  when `NODE_ENV=development`.
- Passwords are hashed with bcrypt (12 rounds). A disabled restaurant or rider account cannot log
  in (403) or refresh.
- Access is checked per order: a customer sees only their own orders, a restaurant its own, and
  a rider the orders assigned to them. An order the user may not see returns 404, the same as a
  missing order.

## Order statuses

`PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED`, or `CANCELLED`. A new order is PLACED with
payment PENDING; the payment webhook makes it PAID.

| Who | From | To |
|---|---|---|
| Restaurant (own order) | PLACED, only if paid | ACCEPTED |
| Restaurant (own order) | ACCEPTED | READY |
| Rider (assigned) | READY | PICKED_UP |
| Rider (assigned) | PICKED_UP | DELIVERED |
| Customer (own order) | PLACED (paid or not) | CANCELLED |
| Restaurant (own order) | PLACED, ACCEPTED | CANCELLED |
| Admin | PLACED, ACCEPTED, READY | CANCELLED |

- Wrong role or not your order: 403. Wrong current status, or accepting an unpaid order: 409.
  DELIVERED and CANCELLED are final. All rules live in `src/services/order-status.rules.js`.
- Each change runs in one transaction with the order row locked (`SELECT … FOR UPDATE`) and an
  `UPDATE … WHERE status = <current>` guard.
- **Cancellation and refund:** cancelling a PAID order records one mock full refund and sets
  payment to REFUNDED in the same transaction. An unpaid order is cancelled with no refund. A
  payment that arrives for an already cancelled order is stored and refunded at once. Cancelling
  also cancels the order's pending delivery offer. There is no real payment provider.
- **No duplicate orders:** `POST /api/orders` needs an `Idempotency-Key`. The same key with the
  same body returns the original order; with a different body, 409. A unique index on
  (customer, key) covers simultaneous requests.

## How double assignment is prevented

A READY order is offered to one rider at a time (nearest online rider with free capacity).

- **Locks:** offer creation, accept, reject and expiry each run in one transaction that locks the
  order row first and then the rider row (always in that order, so they cannot deadlock), and
  re-read everything under the locks.
- **Unique indexes:** at most one PENDING and at most one ACCEPTED offer per order (partial
  unique indexes in PostgreSQL).
- **Guarded update:** the rider is set with `UPDATE … WHERE status = 'READY' AND riderId IS NULL`.
- **Capacity:** a rider is offered an order only if active orders + pending offers < capacity
  (default 2), and accepting re-checks active orders against capacity under the rider lock.
- **One job per order:** the dispatch job id is `dispatch-<orderId>`, so an order never has two
  retry chains.

**Rider search:** when an order becomes READY, a BullMQ job looks for the nearest suitable rider
within 5 km, then 8 km, then 12 km, waiting 3 s between tries and staying at 12 km until a rider
is found. A rider who rejected or missed the order is skipped for it for 2 minutes. Disabled or
full riders are never offered an order.

`scripts/dispatch-race.js` checks this against a running server (see below).

## Accepting after 30 seconds

Every offer expires 30 seconds after it is created, measured with database time.

- Accepting after that returns **409 `OFFER_EXPIRED`** and changes nothing.
- A delayed `expire-offer` job (30 s) marks the offer EXPIRED if it is still PENDING and past its
  expiry, then queues a new dispatch from 5 km. The rider who missed it is skipped for that order
  for 2 minutes.
- If that job could not be queued, a sweep every 10 s re-queues READY orders that have no rider
  and no live offer.
- Repeating an accept that already succeeded returns 200 with the order.

## Payment webhook

`POST /api/payments/webhook` stands in for a payment provider (mocked).

- **Signature:** header `X-Payment-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of
  "<t>.<raw body>">`, using `PAYMENT_WEBHOOK_SECRET`. A missing or wrong signature, or a `t`
  more than 5 minutes away from the server time, returns 401 and changes nothing.
- **Safe to repeat:** the provider's event id is the primary key, so the same event again returns
  200 with `duplicate: true` and changes nothing.
- **Checks:** the amount must equal the order total, and the order must still be unpaid (else
  409). A payment for an already cancelled order is stored and refunded at once.
- A successful payment sets payment to PAID; the order stays PLACED until the restaurant
  accepts it.

## Admin delay view

`GET /api/admin/orders/delays` checks every unfinished order (up to 1000) and returns a count per
delay reason plus the late orders, those longest in their stage first. The rules live in
`src/services/order-delay.rules.js`, use database time, and the first match wins:

| Reason | When |
|---|---|
| `PAYMENT_PENDING` | PLACED and unpaid for more than 5 min |
| `RESTAURANT_NOT_ACCEPTED` | PLACED, paid more than 5 min ago |
| `KITCHEN_DELAY` | ACCEPTED for more than 20 min |
| `NO_RIDER_AVAILABLE` | READY with no rider for more than 2 min |
| `RIDER_OFFLINE` | READY or PICKED_UP, and the rider has not pinged for 60 s |
| `RIDER_LATE_TO_PICKUP` | READY, rider assigned more than 10 min ago |
| `DELIVERY_DELAY` | PICKED_UP for longer than the expected trip time + 10 min |
| `NOT_LATE` | none of the above |

The same facts (status, rider distance, ETA, delay reason) are used by AI support.
`GET /api/admin/riders/nearby?lat=&lng=&radiusKm=` lists online riders near a point (default
5 km, at most 20 km, at most 100 riders), read from Redis only.

## How location writes scale

`POST /api/riders/:id/location` never touches PostgreSQL.

- One Redis MULTI: `GEOADD riders:geo` (position) and `ZADD riders:lastseen` (server time).
  Both overwrite the rider's previous entry, so Redis holds one entry per rider and no history.
- Then one `PUBLISH` for live tracking, not awaited: the ping does not wait for customers.
- Nearest riders: one `GEOSEARCH … ASC WITHDIST` plus one `ZMSCORE` for all results; offline
  riders (no ping for 60 s) are filtered out.
- A cleanup job removes offline riders every 10 s with one Lua script (atomic, safe with several
  servers).
- Cost: each ping is 2 Redis commands, and riders who keep pinging stay in Redis.

## Live tracking and ETA

`GET /api/orders/:id/track` (customer of the order, or an admin) is a Server-Sent Events stream.
Login uses the normal `Authorization` header (never a token in the URL), so browser clients
need a fetch-based SSE client rather than the built-in `EventSource`.

- `status`: on connect, on every status change and when a rider accepts. The stream closes after
  DELIVERED or CANCELLED.
- `location`: on every rider ping while a rider is assigned and the order is READY or PICKED_UP.
- `rider_offline`: once, when the rider has not pinged for 60 s. A new ping sends `location` again.
- A keep-alive comment every 15 s. A slow client may miss older location events; status events
  are never dropped.

**ETA** (`src/utils/eta.js`, `calculateEtaMinutes`): straight-line (haversine) distance × 1.3 road
factor, at 20 km/h, rounded up, at least 1 minute.

- READY with a rider: rider → restaurant + restaurant → customer + 2 minutes for pickup.
- PICKED_UP: rider → customer.
- Otherwise, or with no recent rider position (including while the rider is offline): `null`.

## How AI support avoids inventing a status

`POST /api/support/ask` (customer only):

- **The code picks the order, not the AI:** the given `order_id` (it must belong to the
  customer), or the customer's latest active order.
- **Facts come from tools:** the model (Gemini) gets two read-only tools with no arguments. Our
  code runs them for that one order and returns only allowlisted fields: status, payment
  status, rider assigned, distance, ETA, delay reason, minutes in stage. No emails, phones,
  addresses or other customers' data.
- **Status comes from the database:** `status` and `delay_reason` in the response are taken from
  the database, not from the AI text.
- **Fallback to a template:** the answer is replaced by a fixed template built from the same
  facts when:
  - Gemini is not configured, fails, times out or calls no tool;
  - the answer claims "delivered", "cancelled" or "refunded" when the facts disagree.
- **Limits:** low temperature (0.2), at most 3 Gemini calls and 60 seconds per question.

The contradiction check only looks for those three words; other wrong wording would not be caught.

## Requests, errors and startup

- **Validation:** every body, URL parameter, query string and required header is checked with Zod.
  A bad value returns 400 with a list of the problems. Unknown body fields are removed (for
  example, a client cannot set an order's total or status).
- **One error format** for every error:
  `{"error": {"code": "ERROR_CODE", "message": "...", "details": {}}}` (`details` only when
  there is something to show). No stack traces. A database or Redis outage returns 503.
- JSON bodies are limited to 100 kB. CORS allows `CORS_ORIGIN`.
- **Startup:** the environment variables are validated first, and the server exits with a clear
  message if one is wrong. It then connects to PostgreSQL (exits on failure) and Redis (keeps
  retrying in the background), starts the cleanup job and the dispatch worker, and listens on
  `PORT`.
- **Graceful shutdown** (SIGINT or SIGTERM): it refuses new tracking streams (503), ends the open
  ones, stops taking HTTP requests, lets running dispatch jobs finish, then closes PostgreSQL and
  Redis. A timer forces the exit if something hangs.
- **Redis per module:** auth data can use a separate Redis via `AUTH_REDIS_URL`; everything else
  uses `REDIS_URL`.

## Scripts

Run from `food-delivery-backend/`:

| Command | What it does |
|---|---|
| `npm run create-admin` | Creates the first admin from `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`. |
| `node scripts/dispatch-race.js [--riders 20] [--orders 60]` | Dispatch concurrency check against a running server. Creates test accounts through `POST /api/eval/actors` and paid orders through the API, marks all orders READY at once, makes riders send every accept twice at the same moment, and has an admin cancel 5 orders during dispatch. Fails (exit 1) on two accepted offers for one order, a rider over capacity, or a stuck order. Needs `EVAL_HOOKS_ENABLED=true` on the server, `PAYMENT_WEBHOOK_SECRET`, and `ADMIN_EMAIL` / `ADMIN_PASSWORD`. Stops after 5 minutes at most. |

**Load test results:** Not measured yet.

## Known limits

- No menu: item names and unit prices come from the customer's request (the server only computes
  the totals).
- ETA uses straight-line distance and ignores the rider's other order (a rider can carry 2).
- Payments and refunds are mocked; there is no real payment provider.
- No email service: password reset tokens are only printed to the console in development.
- No rate limiting.
- No automated tests; endpoints were checked manually and with the script above.
