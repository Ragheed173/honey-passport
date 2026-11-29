import type { z } from "zod";
import type { Operation } from "../_shared/operations.ts";
import { readBytes } from "./bytes.ts";
import { ApiError, forbidden, invalidInput, unavailable } from "./errors.ts";
import type { Session, Supabase } from "./supabase.ts";

type Input<D, K extends string> = D extends Record<K, infer S extends z.ZodType> ? z.output<S>
  : undefined;
type Context<D extends Operation> = {
  request: Request;
  params: Input<D, "params">;
  query: Input<D, "query">;
  body: Input<D, "body">;
  staff: D["access"] extends "staff" ? Session : undefined;
};
type Reply = { data: unknown; cookie?: string };

function validated(schema: z.ZodType | undefined, input: unknown) {
  if (!schema) return undefined;
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw invalidInput(parsed.error);
  return parsed.data;
}

async function jsonInput(request: Request): Promise<unknown> {
  if (
    request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json"
  ) {
    throw new ApiError(415, "json_required", "Use Content-Type application/json.");
  }
  const bytes = await readBytes(request, 16 * 1024);
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new ApiError(400, "invalid_json", "The request body is not valid UTF-8 JSON.");
  }
}

function queryInput(url: URL): Record<string, string> {
  const pairs = [...url.searchParams];
  if (new Set(pairs.map(([key]) => key)).size !== pairs.length) {
    throw new ApiError(400, "duplicate_query_parameter", "Pass each query parameter once.");
  }
  return Object.fromEntries(pairs);
}

export function bind<D extends Operation>(
  spec: D,
  run: (context: Context<D>) => Promise<Reply>,
) {
  const pattern = new RegExp(`^${spec.path.replaceAll(/\{([a-z_]+)\}/g, "(?<$1>[^/]+)")}$`);
  return {
    spec,
    pattern,
    async run(request: Request, params: Record<string, string>, url: URL, db: Supabase) {
      const staff = spec.access === "staff" ? await db.staff(request) : undefined;
      const query = queryInput(url);
      if (!spec.query && Object.keys(query).length > 0) {
        throw new ApiError(
          400,
          "unexpected_query_parameter",
          "This route accepts no query parameters.",
        );
      }
      const result = await run({
        request,
        staff,
        params: validated(spec.params, params),
        query: validated(spec.query, query),
        body: spec.body ? validated(spec.body, await jsonInput(request)) : undefined,
      } as Context<D>);
      const response = spec.response.safeParse(result.data);
      if (!response.success) throw unavailable();
      return { data: response.data, cookie: result.cookie };
    },
  };
}

type Bound = ReturnType<typeof bind>;
type Log = (
  event: { event: string; operation: string; request_id: string; status: number },
) => void;

export function router(routes: Bound[], db: Supabase, webOrigin: string, log: Log) {
  return async (request: Request): Promise<Response> => {
    const requestId = crypto.randomUUID();
    const origin = request.headers.get("Origin");
    const headers = new Headers({
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Request-ID": requestId,
      "Referrer-Policy": "no-referrer",
      "Vary": "Origin",
    });
    if (origin === webOrigin) {
      headers.set("Access-Control-Allow-Origin", webOrigin);
      headers.set("Access-Control-Allow-Credentials", "true");
      headers.set("Access-Control-Expose-Headers", "X-Request-ID, Retry-After");
    }
    let operation = "unmatched";
    try {
      if (origin && origin !== webOrigin) throw forbidden();
      const url = new URL(request.url);
      const path = url.pathname.replace(/^\/functions\/v1\/api(?=\/|$)/, "/api");
      const resource = path.startsWith("/api/v1/") ? path.slice("/api/v1".length) : "";
      const matches = routes.flatMap((route) => {
        const match = route.pattern.exec(resource);
        return match ? [{ route, params: match.groups ?? {} }] : [];
      });
      if (!matches.length) throw new ApiError(404, "not_found", "The API route was not found.");
      const preflight = request.method === "OPTIONS";
      const method = preflight
        ? request.headers.get("Access-Control-Request-Method")
        : request.method;
      const found = matches.find(({ route }) => route.spec.method === method);
      const allowed = matches.map(({ route }) => route.spec.method).join(", ");
      if (!found) {
        throw new ApiError(405, "method_not_allowed", "The method is not allowed.", undefined, {
          Allow: allowed,
        });
      }
      if (preflight) {
        if (origin !== webOrigin) throw forbidden();
        headers.set("Access-Control-Allow-Methods", allowed);
        headers.set(
          "Access-Control-Allow-Headers",
          "Authorization, Content-Type, apikey, x-client-info",
        );
        headers.set("Access-Control-Max-Age", "600");
        return new Response(null, { status: 204, headers });
      }
      const { route, params } = found;
      operation = route.spec.id;
      if (route.spec.access === "browser" && origin !== webOrigin) throw forbidden();
      const reply = await route.run(request, params, url, db);
      if (reply.cookie) headers.append("Set-Cookie", reply.cookie);
      return Response.json(reply.data, { status: route.spec.status ?? 200, headers });
    } catch (cause) {
      const failure = cause instanceof ApiError ? cause : new ApiError(
        500,
        "internal_error",
        "An unexpected error occurred.",
      );
      if (failure.status >= 500) {
        log({
          event: failure.code,
          operation,
          request_id: requestId,
          status: failure.status,
        });
      }
      new Headers(failure.headers).forEach((value, key) => headers.set(key, value));
      return Response.json({
        error: { code: failure.code, message: failure.message, issues: failure.issues },
        request_id: requestId,
      }, { status: failure.status, headers });
    }
  };
}
