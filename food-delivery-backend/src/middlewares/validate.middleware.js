import { ApiError } from "../utils/ApiError.js";

const SOURCES = ["body", "params", "query", "headers"];

/**
 * Validate parts of the request with Zod schemas before the controller runs.
 * Parsed data is stored in req.validated.{body,params,query,headers}; the original
 * req.body / req.params / req.query / req.headers are left untouched (req.query is
 * read-only in Express 5). Header names are lowercase in req.headers, so header
 * schemas must use lowercase keys, e.g. { "idempotency-key": ... }.
 *
 * Usage: validate({ body: loginSchema })
 *        validate({ params: idSchema, query: listSchema })
 *        validate({ headers: idempotencyHeaderSchema, body: createOrderSchema })
 */
export function validate(schemas) {
  const unknown = Object.keys(schemas ?? {}).filter((key) => !SOURCES.includes(key));
  if (!schemas || unknown.length > 0 || Object.keys(schemas).length === 0) {
    throw new Error("validate() expects an object with body, params, query and/or headers schemas");
  }

  return (req, _res, next) => {
    const validated = { body: {}, params: {}, query: {}, headers: {} };
    const issues = [];

    for (const source of SOURCES) {
      const schema = schemas[source];
      if (!schema) continue;

      const result = schema.safeParse(req[source] ?? {});
      if (result.success) {
        validated[source] = result.data;
      } else {
        for (const issue of result.error.issues) {
          issues.push({ source, path: issue.path.join("."), message: issue.message });
        }
      }
    }

    if (issues.length > 0) {
      throw ApiError.badRequest("Validation failed", { issues });
    }

    req.validated = validated;
    next();
  };
}
