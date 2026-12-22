# Food Delivery Backend

Node.js 20+, Express 5, JavaScript ES Modules (no TypeScript). Dependencies: express, zod,
jsonwebtoken, dotenv, cors. Dev: nodemon.
Testing is done manually with Postman (no automated test suite).

Current state: **foundation only**. No features, no database, no business endpoints.

## Commands

```bash
npm install     # install dependencies
npm run dev     # start with nodemon (auto-restart)
npm start       # start normally
```

## Folder structure

```
src/
  controllers/   HTTP request/response handling           (empty)
  services/      business logic                           (empty)
  models/        database queries / data operations       (empty)
  routes/        endpoint definitions                     (empty)
  validators/    reusable Zod schemas                     (empty)
  db/            database connections                     (empty)
  middleware/
    jwt.js           signToken(payload), verifyToken(token)
    authenticate.js  Bearer token -> req.user
    requireRole.js   requireRole(...roles), ROLES
    validate.js      validate({ body, params, query }) -> req.validated
  config/env.js      validated environment config (dotenv + Zod)
  utils/
    ApiError.js      ApiError class + notFoundHandler + errorHandler
    ApiResponse.js   ApiResponse class for success responses
  app.js             builds and exports the Express app (does not listen)
  index.js           starts the HTTP server, handles shutdown
```

## Architecture and request flow

```
Routes -> Middleware -> Controllers -> Services -> Models -> Database
```

| Layer       | Responsibility                                                         |
|-------------|------------------------------------------------------------------------|
| Routes      | Define endpoints; wire middleware to controllers. No logic.            |
| Middleware  | Authentication, authorization, request validation.                     |
| Controllers | Read `req.validated` / `req.user`, call a service, send `ApiResponse`. |
| Services    | Business logic. Throw `ApiError`. Know nothing about `req`/`res`.      |
| Models      | Database queries only. No business rules.                              |
| Validators  | Reusable Zod schemas used with `validate()`.                           |
| DB          | Database connection setup.                                             |

Each layer only calls the layer directly below it. Do not mix responsibilities.

Order in `app.js`: CORS -> `express.json` (captures `req.rawBody`) -> **API routes** ->
404 handler -> error handler (always last).

## Authentication and authorization

- Token is read **only** from `Authorization: Bearer <token>`. No cookies.
- JWTs are HS256 only, signed with `JWT_SECRET`, expire after `JWT_EXPIRES_IN`.
- Payload: `{ id: string, role: "CUSTOMER" | "RESTAURANT" | "RIDER" | "ADMIN" }`.
  `signToken` refuses invalid payloads; `verifyToken` rejects tokens whose claims are invalid.
- `authenticate` sets `req.user = { id, role }`. Any failure -> 401 (`UNAUTHORIZED`).
- `requireRole("CUSTOMER", "ADMIN")` runs **after** `authenticate`. Wrong role -> 403
  (`FORBIDDEN`). It never verifies tokens itself.

```js
router.get("/orders/:id", authenticate, requireRole("CUSTOMER", "ADMIN"),
  validate({ params: orderIdSchema }), getOrder);
```

## Validation

- `validate({ body?, params?, query? })` with Zod schemas.
- Parsed data goes to `req.validated = { body, params, query }` (unused parts are `{}`).
- Never overwrite `req.query` (read-only in Express 5). Controllers read `req.validated`.
- Failure -> 400 `BAD_REQUEST` with `details.issues: [{ source, path, message }]`.

## Error handling

- Middleware and services `throw` an `ApiError`. They never send error responses.
  Use helpers: `ApiError.badRequest / unauthorized / forbidden / notFound / conflict(message, details?)`.
- Express 5 forwards rejected promises automatically. **Do not** add an `asyncHandler`.
- Every error response looks like:

```json
{ "error": { "code": "ERROR_CODE", "message": "Error message", "details": {} } }
```

- `details` only when present. Never stack traces or internal messages.
- Unknown errors -> 500 `INTERNAL_SERVER_ERROR` with a generic message, logged via `console.error`.
- Invalid JSON -> 400 `INVALID_JSON`. Unknown route -> 404 `NOT_FOUND`.
- Never log passwords, tokens, secrets, request headers or request bodies.

## Success responses

```js
new ApiResponse(200, user).send(res);
new ApiResponse(201, order).send(res);
new ApiResponse(204, null).send(res);   // no body
```

Data is sent directly as JSON. No `{ success, data }` wrappers. Only 200, 201, 204.

## Environment configuration

Validated at startup in `src/config/env.js`; the process exits with a clear message if invalid.
Secret values are never printed. Import config with `import { env } from "./config/env.js"`;
do not read `process.env` elsewhere.

| Variable       | Rule                           |
|----------------|--------------------------------|
| PORT           | default `3000`                 |
| NODE_ENV       | `development` / `production` / `test`, default `development` |
| JWT_SECRET     | required, at least 32 chars    |
| JWT_EXPIRES_IN | default `1d`                   |
| CORS_ORIGIN    | default `http://localhost:5173`|

`.env` is local only and git-ignored. `.env.example` holds placeholders only.

## Coding conventions

- ES Modules, always include the `.js` extension in relative imports.
- Named exports for middleware and utilities; `app.js` default-exports the app.
- Keep functions small and plain. No classes except `ApiError` and `ApiResponse`.
- Do not add automated tests or testing libraries; endpoints are checked manually with Postman.
- Never add test-only or debug routes to `app.js`.

## Development rules

1. Only implement the step explicitly requested.
2. Do not build future features prematurely.
3. Verify behaviour (start the server, send real requests) before claiming something works.
4. Explain implementations in simple English.
5. Never commit `.env`.
6. Avoid unnecessary dependencies and abstractions.
7. Maintain the existing architecture when extending the project.

## Reserved for later steps (do not create yet)

`prisma/schema.prisma`, `src/db/prisma.js`, `src/db/redis.js`, `worker.js`, user/admin feature
files, signup/login/logout, password hashing, orders, payments, dispatch, restaurant and food
management.
