import type { z } from "zod";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly issues?: Array<{ path: string; code: string }>,
    readonly headers?: HeadersInit,
  ) {
    super(message);
  }
}

export function invalidInput(error: z.ZodError): ApiError {
  return new ApiError(
    400,
    "validation_failed",
    "The input does not match the API contract.",
    error.issues.map(({ path, code }) => ({ path: path.join("."), code })),
  );
}

export const unauthenticated = () =>
  new ApiError(
    401,
    "authentication_required",
    "A valid staff access token is required.",
    undefined,
    {
      "WWW-Authenticate": 'Bearer realm="honey-passport"',
    },
  );
export const forbidden = () => new ApiError(403, "forbidden", "Access to this resource is denied.");
export const conflict = () =>
  new ApiError(409, "state_conflict", "The operation conflicts with existing data or state.");
export const unavailable = () =>
  new ApiError(503, "upstream_unavailable", "A backing service is temporarily unavailable.");

export function databaseError(payload: { code?: string; message?: string }): ApiError {
  const { code, message } = payload;
  if (code === "42501") return forbidden();
  if (
    code === "23505" || code === "55000" || (code === "22023" && message?.endsWith("_conflict"))
  ) {
    return conflict();
  }
  if (["22023", "22P02", "22007", "22008", "23502", "23503", "23514"].includes(code ?? "")) {
    return new ApiError(400, "invalid_operation", "The operation parameters are invalid.");
  }
  if (code === "40001" || code === "40P01") {
    return new ApiError(
      503,
      "retryable_operation",
      "Retry the operation with the same request ID.",
      undefined,
      { "Retry-After": "1" },
    );
  }
  return unavailable();
}
