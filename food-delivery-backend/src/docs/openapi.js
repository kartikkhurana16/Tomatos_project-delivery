/*
 * OpenAPI 3 description of every route. Served at GET /openapi.json (raw) and GET /docs (page).
 * Fields and limits are copied from src/validators/*, responses from the controllers/services.
 * Every example value is fake. Keep this file in step with the routes.
 */

// ---- Helpers ----------------------------------------------------------------------------------

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema, example) => ({ "application/json": { schema, ...(example === undefined ? {} : { example }) } });
const ok = (description, schema, example) => ({ description, content: json(schema, example) });
const noContent = { description: "No content (empty body)." };

/** An error response; `messages` lists every message this status can carry on this route. */
const err = (code, messages) => ({
  description: messages.map((m) => `\`${m}\``).join(" · "),
  content: json(ref("Error"), { error: { code, message: messages[0] } }),
});
const validationErr = (example) => ({
  description:
    "Validation failed. `details.issues` lists every problem as `{source, path, message}`. A body that is not valid JSON gives `INVALID_JSON`; a body over 100 kB gives 413 `PAYLOAD_TOO_LARGE`.",
  content: json(ref("ValidationError"), {
    error: { code: "BAD_REQUEST", message: "Validation failed", details: { issues: [example] } },
  }),
});
const unauthorized = err("UNAUTHORIZED", [
  "Missing Authorization header",
  "Malformed Authorization header",
  "Access token has expired",
  "Invalid access token",
  "Session has ended, please log in again",
]);
const wrongRole = err("FORBIDDEN", ["You do not have permission to perform this action"]);
const unavailable = (messages = ["Session service is temporarily unavailable"]) => err("SERVICE_UNAVAILABLE", messages);
const bearer = [{ bearerAuth: [] }];
const uuidParam = (name, description) => ({
  name, in: "path", required: true, description, schema: { type: "string", format: "uuid" },
  example: "3f6c2a1e-8b4d-4c7a-9e2f-1a2b3c4d5e6f",
});
const pageQuery = [
  { name: "page", in: "query", required: false, schema: { type: "integer", minimum: 1, default: 1 } },
  { name: "limit", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 100, default: 20 } },
];

const ID = {
  customer: "1c9d4e2a-7b3f-4a6e-8d5c-0f1e2d3c4b5a",
  admin: "2d8e5f3b-6c4a-4b7f-9e6d-1a2b3c4d5e6f",
  restaurant: "4a7b8c9d-1e2f-4a3b-8c5d-6e7f8a9b0c1d",
  rider: "5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e",
  order: "6c7d8e9f-0a1b-4c2d-9e3f-4a5b6c7d8e9f",
  offer: "7d8e9f0a-1b2c-4d3e-8f4a-5b6c7d8e9f0a",
};
const TOKENS = {
  accessToken: "<access-token (JWT)>",
  refreshToken: "<session-id>.<43 random base64url characters>",
};
const EXAMPLE_ORDER = {
  id: ID.order,
  customerId: ID.customer,
  restaurantId: ID.restaurant,
  riderId: null,
  status: "PLACED",
  paymentStatus: "PENDING",
  items: [{ name: "Paneer Tikka", quantity: 2, unitPrice: 24900, lineTotal: 49800 }],
  total: 49800,
  pickupAddress: "12 MG Road, Example City",
  pickupLat: 28.6139,
  pickupLng: 77.209,
  deliveryAddress: "Flat 4B, Example Apartments",
  deliveryLat: 28.6219,
  deliveryLng: 77.2183,
  acceptedAt: null,
  readyAt: null,
  pickedUpAt: null,
  deliveredAt: null,
  cancelledAt: null,
  createdAt: "2026-01-15T12:00:00.000Z",
  updatedAt: "2026-01-15T12:00:00.000Z",
};

// ---- Reusable field schemas (from src/validators/auth.validator.js) ----------------------------

const email = { type: "string", format: "email", maxLength: 254, description: "Trimmed and stored in lowercase." };
const password = { type: "string", description: "8–72 bytes (UTF-8). bcrypt only uses 72 bytes, so the limit is in bytes." };
const name = { type: "string", minLength: 1, maxLength: 100, description: "Trimmed." };
const phone = {
  type: "string",
  description: "10–15 digits, optional leading `+`. Spaces, dashes and brackets are removed first.",
};

// ---- Account groups: the six shared auth routes ----------------------------------------------

const GROUPS = {
  users: { tag: "Customers", role: "CUSTOMER", userSchema: "Customer", signupBody: "SignupBody" },
  admin: { tag: "Admins", role: "ADMIN", userSchema: "Customer", signupBody: "SignupBody" },
  restaurants: { tag: "Restaurants", role: "RESTAURANT", userSchema: "Restaurant", signupBody: "RestaurantSignupBody" },
  riders: { tag: "Riders", role: "RIDER", userSchema: "Rider", signupBody: "RiderSignupBody" },
};
const SIGNUP_EXAMPLES = {
  users: { name: "Asha Customer", email: "asha@example.com", password: "example-password-1" },
  admin: { name: "Second Admin", email: "admin2@example.com", password: "example-password-1" },
  restaurants: {
    name: "Example Kitchen", email: "kitchen@example.com", password: "example-password-1", phone: "+91 98765 43210",
    address: "12 MG Road, Example City", lat: 28.6139, lng: 77.209, description: "North Indian food",
  },
  riders: { name: "Ravi Rider", email: "ravi@example.com", password: "example-password-1", phone: "9876543210", vehicleNumber: "DL01AB1234" },
};
const USER_EXAMPLES = {
  users: { id: ID.customer, name: "Asha Customer", email: "asha@example.com", createdAt: "2026-01-15T12:00:00.000Z", updatedAt: "2026-01-15T12:00:00.000Z", role: "CUSTOMER" },
  admin: { id: ID.admin, name: "Second Admin", email: "admin2@example.com", createdAt: "2026-01-15T12:00:00.000Z", updatedAt: "2026-01-15T12:00:00.000Z", role: "ADMIN" },
  restaurants: {
    id: ID.restaurant, name: "Example Kitchen", email: "kitchen@example.com", phone: "+919876543210", address: "12 MG Road, Example City",
    lat: 28.6139, lng: 77.209, description: "North Indian food", isActive: true, createdAt: "2026-01-15T12:00:00.000Z", updatedAt: "2026-01-15T12:00:00.000Z", role: "RESTAURANT",
  },
  riders: {
    id: ID.rider, name: "Ravi Rider", email: "ravi@example.com", phone: "9876543210", vehicleNumber: "DL01AB1234", capacity: 2,
    isActive: true, createdAt: "2026-01-15T12:00:00.000Z", updatedAt: "2026-01-15T12:00:00.000Z", role: "RIDER",
  },
};

function authPaths(prefix) {
  const g = GROUPS[prefix];
  const base = `/api/${prefix}`;
  const checksActive = g.role === "RESTAURANT" || g.role === "RIDER";
  const adminSignup = prefix === "admin";
  const disabled = err("FORBIDDEN", ["Account is disabled"]);

  return {
    [`${base}/signup`]: {
      post: {
        tags: [g.tag],
        summary: adminSignup ? "Create another admin (admin only)" : `Sign up as ${g.role}`,
        description: adminSignup
          ? "Only a logged-in ADMIN can create another admin. Returns the new admin, **no tokens**. The first admin is created with `npm run create-admin`. Any `role` field is ignored."
          : `Public. Creates a ${g.role} account and logs it in (returns tokens). The role always comes from the route; \`role\`, \`id\`, \`isActive\`${g.role === "RIDER" ? ", `capacity`" : ""} and any other unknown field are stripped.`,
        ...(adminSignup ? { security: bearer } : { security: [] }),
        requestBody: { required: true, content: json(ref(g.signupBody), SIGNUP_EXAMPLES[prefix]) },
        responses: {
          201: adminSignup
            ? ok("Admin created.", { type: "object", properties: { user: ref(g.userSchema) } }, { user: USER_EXAMPLES[prefix] })
            : ok("Account created and logged in.", ref(`${g.userSchema}AuthResult`), { user: USER_EXAMPLES[prefix], ...TOKENS }),
          400: validationErr({ source: "body", path: "email", message: "Invalid email address" }),
          ...(adminSignup ? { 401: unauthorized, 403: wrongRole } : {}),
          409: err("CONFLICT", ["An account with this email already exists"]),
          503: unavailable(),
        },
      },
    },
    [`${base}/login`]: {
      post: {
        tags: [g.tag],
        summary: `Log in as ${g.role}`,
        description: `Public. Looks only in the ${g.role} table: a wrong email, a wrong password or an account of another type all give the same 401.${checksActive ? " A correct password on an inactive account gives 403." : ""} Every login starts a new session (several devices are fine).`,
        security: [],
        requestBody: { required: true, content: json(ref("LoginBody"), { email: SIGNUP_EXAMPLES[prefix].email, password: "example-password-1" }) },
        responses: {
          200: ok("Logged in.", ref(`${g.userSchema}AuthResult`), { user: USER_EXAMPLES[prefix], ...TOKENS }),
          400: validationErr({ source: "body", path: "password", message: "Password is required" }),
          401: err("UNAUTHORIZED", ["Invalid email or password"]),
          ...(checksActive ? { 403: disabled } : {}),
          503: unavailable(),
        },
      },
    },
    [`${base}/refresh`]: {
      post: {
        tags: [g.tag],
        summary: "Get new tokens with a refresh token",
        description: `Public. The refresh token is rotated: the old one stops working. Reusing an old refresh token ends the session (reuse detection). The session must belong to a ${g.role}${checksActive ? " whose account is still active" : ""}; otherwise 401. Every failure is the same 401.`,
        security: [],
        requestBody: { required: true, content: json(ref("RefreshBody"), { refreshToken: TOKENS.refreshToken }) },
        responses: {
          200: ok("New token pair.", ref("Tokens"), TOKENS),
          400: validationErr({ source: "body", path: "refreshToken", message: "refreshToken is required" }),
          401: err("UNAUTHORIZED", ["Invalid or expired refresh token"]),
          503: unavailable(),
        },
      },
    },
    [`${base}/logout`]: {
      post: {
        tags: [g.tag],
        summary: "Log out (end this session)",
        description: `${g.role} only. Deletes the current session, so both of its tokens stop working.`,
        security: bearer,
        responses: { 204: noContent, 401: unauthorized, 403: wrongRole, 503: unavailable() },
      },
    },
    [`${base}/forgot-password`]: {
      post: {
        tags: [g.tag],
        summary: "Request a password reset",
        description:
          "Public. Always answers with the same message, whether or not the email exists. There is no email service: the reset token (valid 15 minutes, single use) is printed to the server console only when NODE_ENV is `development`. It is never returned by the API.",
        security: [],
        requestBody: { required: true, content: json(ref("ForgotPasswordBody"), { email: SIGNUP_EXAMPLES[prefix].email }) },
        responses: {
          200: ok("Always the same.", ref("Message"), { message: "If an account with that email exists, a password reset link has been sent" }),
          400: validationErr({ source: "body", path: "email", message: "Invalid email address" }),
          503: unavailable(),
        },
      },
    },
    [`${base}/reset-password`]: {
      post: {
        tags: [g.tag],
        summary: "Set a new password with a reset token",
        description: `Public. The token works once and only for a ${g.role} account. All of the account's sessions are ended.`,
        security: [],
        requestBody: { required: true, content: json(ref("ResetPasswordBody"), { resetToken: "example-reset-token-not-real-00000000000000", newPassword: "example-password-2" }) },
        responses: {
          200: ok("Password changed.", ref("Message"), { message: "Password has been reset. Please log in again." }),
          400: err("BAD_REQUEST", ["Invalid or expired reset token", "Validation failed"]),
          503: unavailable(),
        },
      },
    },
  };
}

function profilePaths(prefix) {
  const g = GROUPS[prefix];
  return {
    [`/api/${prefix}/me`]: {
      get: {
        tags: [g.tag],
        summary: "My profile",
        description: `${g.role} only.`,
        security: bearer,
        responses: {
          200: ok("The logged-in account.", { type: "object", properties: { user: ref("Customer") } }, { user: USER_EXAMPLES[prefix] }),
          401: unauthorized, 403: wrongRole, 404: err("NOT_FOUND", ["Account not found"]), 503: unavailable(),
        },
      },
      patch: {
        tags: [g.tag],
        summary: "Change my name",
        description: `${g.role} only. Only \`name\` can be changed; any other field is rejected (400).`,
        security: bearer,
        requestBody: { required: true, content: json(ref("UpdateProfileBody"), { name: "New Name" }) },
        responses: {
          200: ok("Updated account.", { type: "object", properties: { user: ref("Customer") } }, { user: { ...USER_EXAMPLES[prefix], name: "New Name" } }),
          400: validationErr({ source: "body", path: "", message: 'Unrecognized key: "email"' }),
          401: unauthorized, 403: wrongRole, 404: err("NOT_FOUND", ["Account not found"]), 503: unavailable(),
        },
      },
    },
  };
}

// ---- Description (shown at the top of /docs) -----------------------------------------------

const DESCRIPTION = `
Backend for a food delivery service: customers order, restaurants prepare, riders deliver,
admins watch. Every JSON error has the same shape:
\`{"error": {"code": "...", "message": "...", "details": {...}}}\` (\`details\` only when present).
Success bodies are sent as they are, with no wrapper.

## Logging in: Bearer tokens
1. \`POST /api/<group>/login\` (or a public signup) returns \`accessToken\` and \`refreshToken\`.
   Groups: \`users\` (CUSTOMER), \`admin\` (ADMIN), \`restaurants\` (RESTAURANT), \`riders\` (RIDER).
2. Send the access token on every protected request: \`Authorization: Bearer <accessToken>\`.
   It is a JWT (HS256) that expires after \`ACCESS_TOKEN_MINUTES\` (default 90). Each request also
   checks that its session still exists in Redis, so logout works at once.
3. When it expires (401 \`Access token has expired\`), call \`POST /api/<group>/refresh\` with the
   refresh token. You get a new pair; the old refresh token stops working.
4. Tokens are never accepted in the URL, including for the live tracking stream.

Wrong role for a route: 403. Redis unavailable: 503.

## Idempotency-Key (POST /api/orders)
Required header, 1–255 visible ASCII characters (a UUID is typical). Keys are per customer.
- Same key + same body again: **200** with the original order and header \`Idempotent-Replayed: true\`
  (no second order). The body is compared by content, so JSON key order does not matter.
- Same key + a different body: **409**.
- Two simultaneous requests with one key still create one order.
Retry a failed or timed-out request with the **same** key.

## Payment webhook signature (X-Payment-Signature)
\`POST /api/payments/webhook\` has no login; the (mock) payment provider signs it. The header is
named **\`X-Payment-Signature\`**:

\`\`\`
X-Payment-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256>
v1 = HMAC_SHA256(key = PAYMENT_WEBHOOK_SECRET, message = "<t>." + <exact raw request body>)
\`\`\`

Node.js:
\`\`\`js
const body = JSON.stringify({ id: "evt_123", type: "payment.succeeded", orderId, amount: 49800 });
const t = Math.floor(Date.now() / 1000);
const v1 = crypto.createHmac("sha256", process.env.PAYMENT_WEBHOOK_SECRET).update(\`\${t}.\${body}\`).digest("hex");
await fetch(url, { method: "POST", headers: { "content-type": "application/json",
  "x-payment-signature": \`t=\${t},v1=\${v1}\` }, body });
\`\`\`
Sign the exact bytes you send. The signature is checked first, then the time: \`t\` more than
5 minutes away from the server clock gives 401. \`t\` is inside the signed text, so it cannot be
changed. Sending the same event id again within the window returns 200 with \`duplicate: true\`
and changes nothing. Secret not set on the server: 503.

## Live tracking (Server-Sent Events): GET /api/orders/{id}/track
For the order's customer or an admin, with the normal \`Authorization\` header. The browser's built-in
\`EventSource\` cannot send that header, so use a fetch-based SSE client. 401/403/404/503 are
normal JSON errors sent before the stream starts. Then:
\`Content-Type: text/event-stream\`, \`retry: 3000\`, the current status at once, then:

| event | data | when |
|---|---|---|
| \`status\` | \`{order_id, status, rider: {id, name, vehicle_number} \\| null, eta_minutes, updated_at}\` | on connect and on every status change or rider accept |
| \`location\` | \`{order_id, status, rider_id, lat, lng, eta_minutes, updated_at}\` | every rider ping while a rider is assigned and status is READY or PICKED_UP; on connect if the rider is online |
| \`rider_offline\` | \`{order_id, rider_id, last_seen_at}\` | once when the rider has not pinged for 60 s (also right after the status event if already offline) |

A comment line \`: keep-alive\` comes every 15 s. After a \`DELIVERED\` or \`CANCELLED\` status
event the server closes the stream (also when the order is already finished on connect).
\`eta_minutes\` is null without a rider, without a recent position, or while the rider is offline.
A slow client may miss older \`location\` events; status events are never dropped.

## Delivery offers and late accept (409 OFFER_EXPIRED)
A READY order is offered to one nearby rider at a time. Each offer lasts **30 seconds**
(database time). Accepting after that gives **409** with code \`OFFER_EXPIRED\`
(\`{"error": {"code": "OFFER_EXPIRED", "message": "This offer has expired"}}\`); nothing changes
and the order goes to another rider (the late rider is skipped for that order for 2 minutes).
Accepting the same offer again after a successful accept returns 200 with the order.

## Eval hook: POST /api/eval/actors
Exists only when the server runs with \`EVAL_HOOKS_ENABLED=true\` (otherwise 404). The server
refuses to start with it on in production. No login. Creates test riders, restaurants and
customers in one call and returns their ids and ready-to-use access tokens, for load and
concurrency scripts.
`;

// ---- Document ----------------------------------------------------------------------------------

/** operationId from method + path: "post /api/riders/{id}/offers/{offerId}/accept" -> "postRidersIdOffersOfferIdAccept". */
function withOperationIds(document) {
  for (const [path, item] of Object.entries(document.paths)) {
    const words = path.replace(/^\/api\//, "/").split(/[^A-Za-z0-9]+/).filter(Boolean);
    for (const [method, operation] of Object.entries(item)) {
      operation.operationId = method + words.map((w) => w[0].toUpperCase() + w.slice(1)).join("");
    }
  }
  return document;
}

export const openApiDocument = withOperationIds({
  openapi: "3.0.3",
  info: { title: "Food Delivery Backend API", version: "1.0.0", description: DESCRIPTION.trim() },
  servers: [{ url: "/", description: "This server" }],
  tags: [
    { name: "Customers", description: "/api/users — CUSTOMER accounts" },
    { name: "Admins", description: "/api/admin — ADMIN accounts and admin views" },
    { name: "Restaurants", description: "/api/restaurants — RESTAURANT accounts" },
    { name: "Riders", description: "/api/riders — RIDER accounts, location pings, delivery offers" },
    { name: "Orders", description: "/api/orders — create, view, track, change status" },
    { name: "Payments", description: "/api/payments — signed payment webhook" },
    { name: "Support", description: "/api/support — AI support for customers" },
    { name: "Eval", description: "/api/eval — test hook, only when EVAL_HOOKS_ENABLED=true" },
    { name: "Docs", description: "This documentation" },
  ],
  security: bearer,
  paths: {
    ...authPaths("users"),
    ...profilePaths("users"),

    ...authPaths("admin"),
    ...profilePaths("admin"),
    "/api/admin/users": {
      get: {
        tags: ["Admins"],
        summary: "List customers",
        description: "ADMIN only. Paginated. `page` and `limit` are numbers in the query string.",
        security: bearer,
        parameters: pageQuery,
        responses: {
          200: ok("A page of customers.", ref("CustomerList"), { users: [USER_EXAMPLES.users], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } }),
          400: validationErr({ source: "query", path: "limit", message: "Too big: expected number to be <=100" }),
          401: unauthorized, 403: wrongRole, 503: unavailable(),
        },
      },
    },
    "/api/admin/riders/nearby": {
      get: {
        tags: ["Admins"],
        summary: "Online riders near a point",
        description:
          "ADMIN only. Redis only. Riders who pinged in the last 60 seconds within `radiusKm` of the point, nearest first, at most 100. Query values must be plain decimals (`28.6139`, `-77`, `.5`): empty values, `abc`, `1e3` or a repeated key give 400.",
        security: bearer,
        parameters: [
          { name: "lat", in: "query", required: true, schema: { type: "number", minimum: -85.05, maximum: 85.05 }, example: 28.6139 },
          { name: "lng", in: "query", required: true, schema: { type: "number", minimum: -180, maximum: 180 }, example: 77.209 },
          { name: "radiusKm", in: "query", required: false, description: "More than 0, at most 20.", schema: { type: "number", exclusiveMinimum: true, minimum: 0, maximum: 20, default: 5 } },
        ],
        responses: {
          200: ok("Nearest first.", ref("NearbyRiders"), { riders: [{ riderId: ID.rider, distanceKm: 0.84, secondsSinceLastPing: 4 }] }),
          400: validationErr({ source: "query", path: "lat", message: "lat must be a number" }),
          401: unauthorized, 403: wrongRole,
          503: unavailable(["Session service is temporarily unavailable", "Location service is temporarily unavailable"]),
        },
      },
    },
    "/api/admin/orders/delays": {
      get: {
        tags: ["Admins"],
        summary: "Late orders and delay counts",
        description:
          "ADMIN only. Checks unfinished orders (not DELIVERED/CANCELLED), at most 1000, oldest first. `counts` has every delay reason; `late_orders` are sorted by time in the current stage, longest first; `truncated` is true when more than 1000 orders were unfinished.",
        security: bearer,
        responses: {
          200: ok("Delay view.", ref("OrderDelays"), {
            counts: { PAYMENT_PENDING: 0, RESTAURANT_NOT_ACCEPTED: 1, KITCHEN_DELAY: 0, NO_RIDER_AVAILABLE: 0, RIDER_OFFLINE: 0, RIDER_LATE_TO_PICKUP: 0, DELIVERY_DELAY: 0, NOT_LATE: 3 },
            late_orders: [{ order_id: ID.order, status: "PLACED", payment_status: "PAID", rider_assigned: false, rider_distance_km: null, eta_minutes: null, is_late: true, delay_reason: "RESTAURANT_NOT_ACCEPTED", minutes_in_current_stage: 12 }],
            checked_orders: 4,
            truncated: false,
          }),
          401: unauthorized, 403: wrongRole,
          503: unavailable(["Session service is temporarily unavailable", "Location service is temporarily unavailable"]),
        },
      },
    },

    ...authPaths("restaurants"),
    "/api/restaurants/me/orders": {
      get: {
        tags: ["Restaurants"],
        summary: "My restaurant's orders",
        description: "RESTAURANT only. Its own orders, newest first, optionally filtered by status.",
        security: bearer,
        parameters: [{ name: "status", in: "query", required: false, schema: ref("OrderStatus") }, ...pageQuery],
        responses: {
          200: ok("A page of orders.", ref("OrderList"), { orders: [EXAMPLE_ORDER], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } }),
          400: validationErr({ source: "query", path: "status", message: "status must be one of PLACED, ACCEPTED, READY, PICKED_UP, DELIVERED, CANCELLED" }),
          401: unauthorized, 403: wrongRole, 503: unavailable(),
        },
      },
    },

    ...authPaths("riders"),
    "/api/riders/{id}/location": {
      post: {
        tags: ["Riders"],
        summary: "Location ping",
        description:
          "RIDER only; `{id}` must be the rider in the token. Saves the latest position and the server time in Redis only (no database), then publishes it to live tracking. The rider counts as online for 60 seconds after each ping. Any extra field (e.g. a client timestamp) is ignored.",
        security: bearer,
        parameters: [{ name: "id", in: "path", required: true, description: "The logged-in rider's own id.", schema: { type: "string" }, example: ID.rider }],
        requestBody: { required: true, content: json(ref("LocationBody"), { lat: 28.6145, lng: 77.2101 }) },
        responses: {
          200: ok("Saved.", { type: "object", properties: { ok: { type: "boolean", enum: [true] } } }, { ok: true }),
          400: validationErr({ source: "body", path: "lat", message: "lat is required and must be a number" }),
          401: unauthorized,
          403: err("FORBIDDEN", ["You can only update your own location", "You do not have permission to perform this action"]),
          503: unavailable(["Session service is temporarily unavailable", "Location service is temporarily unavailable"]),
        },
      },
    },
    "/api/riders/{id}/offers": {
      get: {
        tags: ["Riders"],
        summary: "My live delivery offers",
        description: "RIDER only, own `{id}` only. PENDING offers that have not expired yet (database time).",
        security: bearer,
        parameters: [{ name: "id", in: "path", required: true, description: "The logged-in rider's own id.", schema: { type: "string" }, example: ID.rider }],
        responses: {
          200: ok("Exactly `{offers: [{offer_id, order_id}]}`.", ref("OfferList"), { offers: [{ offer_id: ID.offer, order_id: ID.order }] }),
          401: unauthorized,
          403: err("FORBIDDEN", ["You can only access your own offers", "You do not have permission to perform this action"]),
          503: unavailable(),
        },
      },
    },
    "/api/riders/{id}/offers/{offerId}/accept": {
      post: {
        tags: ["Riders"],
        summary: "Accept a delivery offer",
        description:
          "RIDER only, own `{id}` only. One transaction: lock the order, lock the rider, re-read the offer, check, then mark the offer ACCEPTED and set the order's rider together. The order stays READY. **Late accept** (offer older than 30 s, or already EXPIRED): 409 `OFFER_EXPIRED`. Repeating a successful accept returns 200 with the order again.",
        security: bearer,
        parameters: [uuidParam("id", "The logged-in rider's own id."), uuidParam("offerId", "The offer id.")],
        responses: {
          200: ok("The order, now with `riderId` set (status READY).", ref("Order"), { ...EXAMPLE_ORDER, riderId: ID.rider, status: "READY", paymentStatus: "PAID" }),
          400: validationErr({ source: "params", path: "offerId", message: "Offer id must be a valid UUID" }),
          401: unauthorized,
          403: err("FORBIDDEN", ["This offer belongs to another rider", "You can only access your own offers"]),
          404: err("NOT_FOUND", ["Offer not found", "Order not found"]),
          409: {
            description:
              "`OFFER_EXPIRED`: `This offer has expired` (late accept). `CONFLICT`: `This offer is no longer valid` · `This offer was rejected` · `This offer was cancelled` · `This order is no longer available` · `You already have as many orders as your capacity allows`",
            content: json(ref("Error"), { error: { code: "OFFER_EXPIRED", message: "This offer has expired" } }),
          },
          503: unavailable(),
        },
      },
    },
    "/api/riders/{id}/offers/{offerId}/reject": {
      post: {
        tags: ["Riders"],
        summary: "Reject a delivery offer",
        description:
          "RIDER only, own `{id}` only. PENDING -> REJECTED; the order is offered to someone else (this rider is skipped for it for 2 minutes). Repeating a reject returns 200 again.",
        security: bearer,
        parameters: [uuidParam("id", "The logged-in rider's own id."), uuidParam("offerId", "The offer id.")],
        responses: {
          200: ok("Rejected.", ref("RejectResult"), { offer_id: ID.offer, order_id: ID.order, status: "REJECTED" }),
          400: validationErr({ source: "params", path: "offerId", message: "Offer id must be a valid UUID" }),
          401: unauthorized,
          403: err("FORBIDDEN", ["This offer belongs to another rider", "You can only access your own offers"]),
          404: err("NOT_FOUND", ["Offer not found"]),
          409: {
            description: "`OFFER_EXPIRED`: `This offer has expired`. `CONFLICT`: `This offer was accepted` · `This offer was cancelled`",
            content: json(ref("Error"), { error: { code: "OFFER_EXPIRED", message: "This offer has expired" } }),
          },
          503: unavailable(),
        },
      },
    },

    "/api/orders": {
      post: {
        tags: ["Orders"],
        summary: "Place an order",
        description:
          "CUSTOMER only. The server computes `lineTotal = quantity × unitPrice` and `total`; a client `total`, `status`, pickup fields or any other extra field is ignored. Pickup address and coordinates are copied from the restaurant. There is no menu yet, so unit prices come from the request. A new order starts PLACED with payment PENDING. See **Idempotency-Key** above.",
        security: bearer,
        parameters: [{
          name: "Idempotency-Key", in: "header", required: true, description: "1–255 visible ASCII characters, per customer.",
          schema: { type: "string", minLength: 1, maxLength: 255, pattern: "^[\\x21-\\x7E]{1,255}$" }, example: "9b2f4c6e-1d3a-4e5b-8c7d-0a1b2c3d4e5f",
        }],
        requestBody: {
          required: true,
          content: json(ref("CreateOrderBody"), {
            restaurantId: ID.restaurant, items: [{ name: "Paneer Tikka", quantity: 2, unitPrice: 24900 }],
            deliveryAddress: "Flat 4B, Example Apartments", deliveryLat: 28.6219, deliveryLng: 77.2183,
          }),
        },
        responses: {
          201: ok("New order.", ref("Order"), EXAMPLE_ORDER),
          200: {
            description: "Replay: same Idempotency-Key and same body. The original order, with header `Idempotent-Replayed: true`.",
            headers: { "Idempotent-Replayed": { schema: { type: "string", enum: ["true"] } } },
            content: json(ref("Order"), EXAMPLE_ORDER),
          },
          400: validationErr({ source: "headers", path: "idempotency-key", message: "Idempotency-Key header is required" }),
          401: unauthorized, 403: wrongRole,
          404: err("NOT_FOUND", ["Restaurant not found"]),
          409: err("CONFLICT", ["This Idempotency-Key was already used with a different request body", "Restaurant is not accepting orders"]),
          503: unavailable(["Session service is temporarily unavailable", "Database is temporarily unavailable"]),
        },
      },
    },
    "/api/orders/{id}": {
      get: {
        tags: ["Orders"],
        summary: "View an order",
        description: "The order's customer, its restaurant, its assigned rider, or any admin. Anyone else gets 404, the same as for a missing order, so order ids cannot be probed.",
        security: bearer,
        parameters: [uuidParam("id", "Order id.")],
        responses: {
          200: ok("The order.", ref("Order"), EXAMPLE_ORDER),
          400: validationErr({ source: "params", path: "id", message: "Order id must be a valid UUID" }),
          401: unauthorized, 404: err("NOT_FOUND", ["Order not found"]), 503: unavailable(),
        },
      },
    },
    "/api/orders/{id}/track": {
      get: {
        tags: ["Orders"],
        summary: "Live tracking stream (Server-Sent Events)",
        description:
          "The order's own customer or an admin. Another customer's order gives 404; restaurants and riders get 403. Errors before the stream are JSON; after that the response is `text/event-stream` (see **Live tracking** above for every event).",
        security: bearer,
        parameters: [uuidParam("id", "Order id.")],
        responses: {
          200: {
            description:
              "Headers: `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `Connection: keep-alive`, `X-Accel-Buffering: no`. Events: `status` (data: StatusEvent), `location` (data: LocationEvent), `rider_offline` (data: RiderOfflineEvent).",
            "x-sse-events": { status: ref("StatusEvent"), location: ref("LocationEvent"), rider_offline: ref("RiderOfflineEvent") },
            content: {
              "text/event-stream": {
                schema: { type: "string" },
                example:
                  `retry: 3000\n\nevent: status\ndata: {"order_id":"${ID.order}","status":"READY","rider":{"id":"${ID.rider}","name":"Ravi Rider","vehicle_number":"DL01AB1234"},"eta_minutes":14,"updated_at":"2026-01-15T12:20:00.000Z"}\n\n` +
                  `event: location\ndata: {"order_id":"${ID.order}","status":"READY","rider_id":"${ID.rider}","lat":28.6145,"lng":77.2101,"eta_minutes":14,"updated_at":"2026-01-15T12:20:05.000Z"}\n\n` +
                  `: keep-alive\n\n` +
                  `event: rider_offline\ndata: {"order_id":"${ID.order}","rider_id":"${ID.rider}","last_seen_at":"2026-01-15T12:20:05.000Z"}\n\n`,
              },
            },
          },
          400: validationErr({ source: "params", path: "id", message: "Order id must be a valid UUID" }),
          401: unauthorized, 403: wrongRole, 404: err("NOT_FOUND", ["Order not found"]),
          503: unavailable(["Session service is temporarily unavailable", "Tracking service is temporarily unavailable", "Server is shutting down"]),
        },
      },
    },
    "/api/orders/{id}/status": {
      post: {
        tags: ["Orders"],
        summary: "Change an order's status",
        description: [
          "Any logged-in role; the rules decide. One locked transaction.",
          "",
          "| Role | From | To |",
          "|---|---|---|",
          "| RESTAURANT (own) | PLACED, only if paymentStatus is PAID | ACCEPTED |",
          "| RESTAURANT (own) | ACCEPTED | READY |",
          "| RIDER (assigned) | READY | PICKED_UP |",
          "| RIDER (assigned) | PICKED_UP | DELIVERED |",
          "| CUSTOMER (own) | PLACED (paid or unpaid) | CANCELLED |",
          "| RESTAURANT (own) | PLACED, ACCEPTED | CANCELLED |",
          "| ADMIN | PLACED, ACCEPTED, READY | CANCELLED |",
          "",
          "DELIVERED and CANCELLED are final; PLACED can never be set. Cancelling a PAID order records one mock full refund and sets paymentStatus REFUNDED; an unpaid order is cancelled with no refund. Cancelling also cancels the order's pending delivery offer.",
        ].join("\n"),
        security: bearer,
        parameters: [uuidParam("id", "Order id.")],
        requestBody: { required: true, content: json(ref("StatusBody"), { status: "ACCEPTED" }) },
        responses: {
          200: ok("The updated order.", ref("Order"), { ...EXAMPLE_ORDER, status: "ACCEPTED", paymentStatus: "PAID", acceptedAt: "2026-01-15T12:05:00.000Z", updatedAt: "2026-01-15T12:05:00.000Z" }),
          400: validationErr({ source: "body", path: "status", message: "status must be one of PLACED, ACCEPTED, READY, PICKED_UP, DELIVERED, CANCELLED" }),
          401: unauthorized,
          403: err("FORBIDDEN", ["Your role cannot set an order to <STATUS>", "You can only change the status of your own orders"]),
          404: err("NOT_FOUND", ["Order not found"]),
          409: err("CONFLICT", [
            "Cannot change order status from <CURRENT> to <STATUS>",
            "An order cannot be moved to PLACED",
            "Order must be PAID before it can be ACCEPTED (payment is PENDING)",
            "Order status changed, please retry",
          ]),
          503: unavailable(),
        },
      },
    },

    "/api/payments/webhook": {
      post: {
        tags: ["Payments"],
        summary: "Payment succeeded (signed webhook)",
        description:
          "No login: signed with `X-Payment-Signature` (see **Payment webhook signature** above). One transaction with the order locked. Success: the payment is stored and paymentStatus becomes PAID (status stays PLACED). If the order was already CANCELLED, the payment is stored, refunded at once (mock) and paymentStatus becomes REFUNDED. The same event id again: 200 with `duplicate: true`, nothing changes.",
        security: [],
        parameters: [{
          name: "X-Payment-Signature", in: "header", required: true, schema: { type: "string" },
          description: "`t=<unix seconds>,v1=<hex HMAC-SHA256 of \"<t>.<raw body>\">`", example: "t=1768478400,v1=<64 hex characters>",
        }],
        requestBody: { required: true, content: json(ref("PaymentWebhookBody"), { id: "evt_example_123", type: "payment.succeeded", orderId: ID.order, amount: 49800 }) },
        responses: {
          200: ok("Processed (or a repeat).", ref("PaymentWebhookResult"), { received: true, duplicate: false, order: { ...EXAMPLE_ORDER, paymentStatus: "PAID" } }),
          400: validationErr({ source: "body", path: "type", message: 'type must be "payment.succeeded"' }),
          401: err("UNAUTHORIZED", ["Invalid payment signature", "Payment webhook timestamp is outside the allowed 5-minute window"]),
          404: err("NOT_FOUND", ["Order not found"]),
          409: err("CONFLICT", [
            "Payment amount <amount> does not match the order total <total>",
            "Order payment is already <PAID|REFUNDED>",
            "This event id was already used for another order",
            "This event id was already used",
            "Order changed while processing the payment, retry",
          ]),
          503: err("SERVICE_UNAVAILABLE", ["Payments are not configured", "Database is temporarily unavailable"]),
        },
      },
    },

    "/api/support/ask": {
      post: {
        tags: ["Support"],
        summary: "Ask AI support about an order",
        description:
          "CUSTOMER only; the customer always comes from the token (a `customerId` in the body is ignored). With `order_id`: that order (another customer's gives 403). Without it: the latest active order, else the latest order. `status` and `delay_reason` in the response come from the database, not from the AI. The AI (Gemini) only sees read-only facts about this one order; if Gemini is not configured, fails, or its answer contradicts the real status, a fixed template answer built from the facts is returned instead. No orders: a fixed sentence and nulls.",
        security: bearer,
        requestBody: { required: true, content: json(ref("AskBody"), { question: "Where is my order?", order_id: ID.order }) },
        responses: {
          200: ok("Answer.", ref("AskResult"), { answer: "The rider is on the way with your order. It should arrive in about 9 minutes.", order_id: ID.order, status: "PICKED_UP", delay_reason: "NOT_LATE" }),
          400: validationErr({ source: "body", path: "question", message: "question is required" }),
          401: unauthorized,
          403: err("FORBIDDEN", ["This order belongs to another customer", "You do not have permission to perform this action"]),
          404: err("NOT_FOUND", ["Order not found"]),
          503: unavailable(["Session service is temporarily unavailable", "Location service is temporarily unavailable", "Database is temporarily unavailable"]),
        },
      },
    },

    "/api/eval/actors": {
      post: {
        tags: ["Eval"],
        summary: "Create test accounts with tokens (eval hook)",
        description:
          "Only when the server runs with `EVAL_HOOKS_ENABLED=true` (otherwise 404); never in production. No login. Creates the requested riders, restaurants and customers (one shared random password, never returned), gives each a normal session and access token, and places restaurants and riders at random points within 2 km of `near`. Riders start online (their first location is saved) and go offline after 60 s without a ping. Counts are JSON integers 0–500.",
        security: [],
        requestBody: { required: true, content: json(ref("EvalActorsBody"), { riders: 2, restaurants: 1, customers: 2, near: { lat: 28.6139, lng: 77.209 }, rider_capacity: 2 }) },
        responses: {
          200: ok("Ids and access tokens (no wrapper).", ref("EvalActorsResult"), {
            riders: [{ id: ID.rider, token: "<access-token>", capacity: 2 }, { id: "8e9f0a1b-2c3d-4e4f-9a5b-6c7d8e9f0a1b", token: "<access-token>", capacity: 2 }],
            restaurants: [{ id: ID.restaurant, token: "<access-token>" }],
            customers: [{ id: ID.customer, token: "<access-token>" }, { id: "9f0a1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c", token: "<access-token>" }],
          }),
          400: validationErr({ source: "body", path: "riders", message: "riders must be at most 500" }),
          404: err("NOT_FOUND", ["Route POST /api/eval/actors not found"]),
          503: unavailable(["Session service is temporarily unavailable", "Location service is temporarily unavailable"]),
        },
      },
    },

    "/openapi.json": {
      get: {
        tags: ["Docs"], summary: "This OpenAPI document (JSON)", security: [],
        responses: { 200: { description: "OpenAPI 3 document.", content: { "application/json": { schema: { type: "object" } } } } },
      },
    },
    "/docs": {
      get: {
        tags: ["Docs"], summary: "This documentation as a readable page", security: [],
        responses: { 200: { description: "HTML page (Swagger UI).", content: { "text/html": { schema: { type: "string" } } } } },
      },
    },
  },

  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT", description: "`Authorization: Bearer <accessToken>` from login, signup or refresh." },
    },
    schemas: {
      Error: {
        type: "object", required: ["error"],
        properties: {
          error: {
            type: "object", required: ["code", "message"],
            properties: {
              code: { type: "string", example: "NOT_FOUND", description: "BAD_REQUEST, INVALID_JSON, UNAUTHORIZED, FORBIDDEN, NOT_FOUND, CONFLICT, OFFER_EXPIRED, PAYLOAD_TOO_LARGE, SERVICE_UNAVAILABLE, INTERNAL_SERVER_ERROR" },
              message: { type: "string" },
              details: { type: "object", description: "Only when present." },
            },
          },
        },
      },
      ValidationError: {
        type: "object",
        properties: {
          error: {
            type: "object",
            properties: {
              code: { type: "string", enum: ["BAD_REQUEST"] },
              message: { type: "string", enum: ["Validation failed"] },
              details: {
                type: "object",
                properties: {
                  issues: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: { source: { type: "string", enum: ["body", "params", "query", "headers"] }, path: { type: "string" }, message: { type: "string" } },
                    },
                  },
                },
              },
            },
          },
        },
      },
      Tokens: {
        type: "object", required: ["accessToken", "refreshToken"],
        properties: {
          accessToken: { type: "string", description: "JWT (HS256), lifetime ACCESS_TOKEN_MINUTES (default 90)." },
          refreshToken: { type: "string", description: "`<sessionId>.<random>`; not a JWT. Session lifetime REFRESH_TOKEN_DAYS (default 7)." },
        },
      },
      Message: { type: "object", properties: { message: { type: "string" } } },
      Customer: {
        type: "object", description: "A CUSTOMER or ADMIN account.",
        properties: {
          id: { type: "string", format: "uuid" }, name: { type: "string" }, email: { type: "string", format: "email" },
          createdAt: { type: "string", format: "date-time" }, updatedAt: { type: "string", format: "date-time" },
          role: { type: "string", enum: ["CUSTOMER", "ADMIN"] },
        },
      },
      Restaurant: {
        type: "object",
        properties: {
          id: { type: "string", format: "uuid" }, name: { type: "string" }, email: { type: "string", format: "email" },
          phone: { type: "string" }, address: { type: "string" }, lat: { type: "number" }, lng: { type: "number" },
          description: { type: "string", nullable: true }, isActive: { type: "boolean" },
          createdAt: { type: "string", format: "date-time" }, updatedAt: { type: "string", format: "date-time" },
          role: { type: "string", enum: ["RESTAURANT"] },
        },
      },
      Rider: {
        type: "object",
        properties: {
          id: { type: "string", format: "uuid" }, name: { type: "string" }, email: { type: "string", format: "email" },
          phone: { type: "string" }, vehicleNumber: { type: "string", nullable: true },
          capacity: { type: "integer", description: "Most active orders at once (default 2)." }, isActive: { type: "boolean" },
          createdAt: { type: "string", format: "date-time" }, updatedAt: { type: "string", format: "date-time" },
          role: { type: "string", enum: ["RIDER"] },
        },
      },
      CustomerAuthResult: { allOf: [{ type: "object", properties: { user: ref("Customer") } }, ref("Tokens")] },
      RestaurantAuthResult: { allOf: [{ type: "object", properties: { user: ref("Restaurant") } }, ref("Tokens")] },
      RiderAuthResult: { allOf: [{ type: "object", properties: { user: ref("Rider") } }, ref("Tokens")] },
      SignupBody: {
        type: "object", required: ["name", "email", "password"],
        properties: { name, email, password },
      },
      RestaurantSignupBody: {
        type: "object", required: ["name", "email", "password", "phone", "address", "lat", "lng"],
        properties: {
          name, email, password, phone,
          address: { type: "string", minLength: 1, maxLength: 500 },
          lat: { type: "number", minimum: -90, maximum: 90 },
          lng: { type: "number", minimum: -180, maximum: 180 },
          description: { type: "string", maxLength: 1000, description: "Optional. Empty means not set." },
        },
      },
      RiderSignupBody: {
        type: "object", required: ["name", "email", "password", "phone"],
        properties: { name, email, password, phone, vehicleNumber: { type: "string", maxLength: 20, description: "Optional. Empty means not set." } },
      },
      LoginBody: {
        type: "object", required: ["email", "password"],
        properties: { email, password: { type: "string", minLength: 1, maxLength: 1024 } },
      },
      RefreshBody: { type: "object", required: ["refreshToken"], properties: { refreshToken: { type: "string", minLength: 1, maxLength: 512 } } },
      ForgotPasswordBody: { type: "object", required: ["email"], properties: { email } },
      ResetPasswordBody: {
        type: "object", required: ["resetToken", "newPassword"],
        properties: { resetToken: { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" }, newPassword: password },
      },
      UpdateProfileBody: { type: "object", required: ["name"], additionalProperties: false, properties: { name } },
      Pagination: {
        type: "object",
        properties: { page: { type: "integer" }, limit: { type: "integer" }, total: { type: "integer" }, totalPages: { type: "integer" } },
      },
      CustomerList: { type: "object", properties: { users: { type: "array", items: ref("Customer") }, pagination: ref("Pagination") } },
      NearbyRiders: {
        type: "object",
        properties: {
          riders: {
            type: "array", maxItems: 100,
            items: { type: "object", properties: { riderId: { type: "string", format: "uuid" }, distanceKm: { type: "number" }, secondsSinceLastPing: { type: "integer" } } },
          },
        },
      },
      DelayReason: {
        type: "string",
        enum: ["PAYMENT_PENDING", "RESTAURANT_NOT_ACCEPTED", "KITCHEN_DELAY", "NO_RIDER_AVAILABLE", "RIDER_OFFLINE", "RIDER_LATE_TO_PICKUP", "DELIVERY_DELAY", "NOT_LATE"],
      },
      SupportFacts: {
        type: "object",
        properties: {
          order_id: { type: "string", format: "uuid" }, status: ref("OrderStatus"), payment_status: ref("PaymentStatus"),
          rider_assigned: { type: "boolean" }, rider_distance_km: { type: "number", nullable: true }, eta_minutes: { type: "integer", nullable: true },
          is_late: { type: "boolean" }, delay_reason: ref("DelayReason"), minutes_in_current_stage: { type: "integer", nullable: true },
        },
      },
      OrderDelays: {
        type: "object",
        properties: {
          counts: { type: "object", additionalProperties: { type: "integer" }, description: "One key per DelayReason." },
          late_orders: { type: "array", items: ref("SupportFacts") },
          checked_orders: { type: "integer" }, truncated: { type: "boolean" },
        },
      },
      OrderStatus: { type: "string", enum: ["PLACED", "ACCEPTED", "READY", "PICKED_UP", "DELIVERED", "CANCELLED"] },
      PaymentStatus: { type: "string", enum: ["PENDING", "PAID", "REFUNDED"] },
      OrderItem: {
        type: "object",
        properties: {
          name: { type: "string" }, quantity: { type: "integer" },
          unitPrice: { type: "integer", description: "Paise." }, lineTotal: { type: "integer", description: "quantity × unitPrice, computed by the server." },
        },
      },
      Order: {
        type: "object",
        properties: {
          id: { type: "string", format: "uuid" }, customerId: { type: "string", format: "uuid" }, restaurantId: { type: "string", format: "uuid" },
          riderId: { type: "string", format: "uuid", nullable: true }, status: ref("OrderStatus"), paymentStatus: ref("PaymentStatus"),
          items: { type: "array", items: ref("OrderItem") }, total: { type: "integer", description: "Paise, computed by the server." },
          pickupAddress: { type: "string" }, pickupLat: { type: "number" }, pickupLng: { type: "number" },
          deliveryAddress: { type: "string" }, deliveryLat: { type: "number" }, deliveryLng: { type: "number" },
          acceptedAt: { type: "string", format: "date-time", nullable: true }, readyAt: { type: "string", format: "date-time", nullable: true },
          pickedUpAt: { type: "string", format: "date-time", nullable: true }, deliveredAt: { type: "string", format: "date-time", nullable: true },
          cancelledAt: { type: "string", format: "date-time", nullable: true },
          createdAt: { type: "string", format: "date-time" }, updatedAt: { type: "string", format: "date-time" },
        },
      },
      OrderList: { type: "object", properties: { orders: { type: "array", items: ref("Order") }, pagination: ref("Pagination") } },
      CreateOrderBody: {
        type: "object", required: ["restaurantId", "items", "deliveryAddress", "deliveryLat", "deliveryLng"],
        properties: {
          restaurantId: { type: "string", format: "uuid" },
          items: {
            type: "array", minItems: 1, maxItems: 50,
            items: {
              type: "object", required: ["name", "quantity", "unitPrice"],
              properties: {
                name: { type: "string", minLength: 1, maxLength: 100 },
                quantity: { type: "integer", minimum: 1, maximum: 50 },
                unitPrice: { type: "integer", minimum: 1, maximum: 10000000, description: "Paise (₹1,00,000 per unit at most)." },
              },
            },
          },
          deliveryAddress: { type: "string", minLength: 1, maxLength: 500 },
          deliveryLat: { type: "number", minimum: -90, maximum: 90 },
          deliveryLng: { type: "number", minimum: -180, maximum: 180 },
        },
        description: "The order total may be at most 100,000,000 paise, else 400.",
      },
      StatusBody: { type: "object", required: ["status"], properties: { status: ref("OrderStatus") } },
      LocationBody: {
        type: "object", required: ["lat", "lng"],
        description: "JSON numbers only (strings and null are rejected).",
        properties: { lat: { type: "number", minimum: -85.05, maximum: 85.05 }, lng: { type: "number", minimum: -180, maximum: 180 } },
      },
      OfferList: {
        type: "object", required: ["offers"],
        properties: { offers: { type: "array", items: { type: "object", required: ["offer_id", "order_id"], properties: { offer_id: { type: "string", format: "uuid" }, order_id: { type: "string", format: "uuid" } } } } },
      },
      RejectResult: {
        type: "object",
        properties: { offer_id: { type: "string", format: "uuid" }, order_id: { type: "string", format: "uuid" }, status: { type: "string", enum: ["REJECTED"] } },
      },
      PaymentWebhookBody: {
        type: "object", required: ["id", "type", "orderId", "amount"],
        properties: {
          id: { type: "string", pattern: "^[A-Za-z0-9_-]{1,255}$", description: "The provider's event id (no `:`)." },
          type: { type: "string", enum: ["payment.succeeded"] },
          orderId: { type: "string", format: "uuid" },
          amount: { type: "integer", minimum: 1, description: "Paise; must equal the order total." },
        },
      },
      PaymentWebhookResult: {
        type: "object",
        properties: { received: { type: "boolean", enum: [true] }, duplicate: { type: "boolean" }, order: ref("Order") },
      },
      AskBody: {
        type: "object", required: ["question"],
        properties: { question: { type: "string", minLength: 1, maxLength: 1000 }, order_id: { type: "string", format: "uuid" } },
      },
      AskResult: {
        type: "object",
        properties: {
          answer: { type: "string" },
          order_id: { type: "string", format: "uuid", nullable: true },
          status: {
            type: "string", nullable: true, description: "From the database. null when the customer has no orders.",
            enum: ["PLACED", "ACCEPTED", "READY", "PICKED_UP", "DELIVERED", "CANCELLED", null],
          },
          delay_reason: {
            type: "string", nullable: true, description: "From the database. null when the customer has no orders.",
            enum: ["PAYMENT_PENDING", "RESTAURANT_NOT_ACCEPTED", "KITCHEN_DELAY", "NO_RIDER_AVAILABLE", "RIDER_OFFLINE", "RIDER_LATE_TO_PICKUP", "DELIVERY_DELAY", "NOT_LATE", null],
          },
        },
      },
      EvalActorsBody: {
        type: "object",
        properties: {
          riders: { type: "integer", minimum: 0, maximum: 500, default: 0 },
          restaurants: { type: "integer", minimum: 0, maximum: 500, default: 0 },
          customers: { type: "integer", minimum: 0, maximum: 500, default: 0 },
          near: {
            type: "object", required: ["lat", "lng"], description: "Default New Delhi (28.6139, 77.209).",
            properties: { lat: { type: "number", minimum: -85.05, maximum: 85.05 }, lng: { type: "number", minimum: -180, maximum: 180 } },
          },
          rider_capacity: { type: "integer", minimum: 1, maximum: 10, default: 2 },
        },
      },
      EvalActorsResult: {
        type: "object",
        properties: {
          riders: { type: "array", items: { type: "object", properties: { id: { type: "string", format: "uuid" }, token: { type: "string" }, capacity: { type: "integer" } } } },
          restaurants: { type: "array", items: { type: "object", properties: { id: { type: "string", format: "uuid" }, token: { type: "string" } } } },
          customers: { type: "array", items: { type: "object", properties: { id: { type: "string", format: "uuid" }, token: { type: "string" } } } },
        },
      },
      StatusEvent: {
        type: "object", description: "SSE `event: status`.",
        properties: {
          order_id: { type: "string", format: "uuid" }, status: ref("OrderStatus"),
          rider: { type: "object", nullable: true, properties: { id: { type: "string", format: "uuid" }, name: { type: "string" }, vehicle_number: { type: "string", nullable: true } } },
          eta_minutes: { type: "integer", nullable: true }, updated_at: { type: "string", format: "date-time" },
        },
      },
      LocationEvent: {
        type: "object", description: "SSE `event: location`. updated_at is the ping's server time.",
        properties: {
          order_id: { type: "string", format: "uuid" }, status: { type: "string", enum: ["READY", "PICKED_UP"] }, rider_id: { type: "string", format: "uuid" },
          lat: { type: "number" }, lng: { type: "number" }, eta_minutes: { type: "integer", nullable: true }, updated_at: { type: "string", format: "date-time" },
        },
      },
      RiderOfflineEvent: {
        type: "object", description: "SSE `event: rider_offline`.",
        properties: { order_id: { type: "string", format: "uuid" }, rider_id: { type: "string", format: "uuid" }, last_seen_at: { type: "string", format: "date-time", nullable: true } },
      },
    },
  },
});
