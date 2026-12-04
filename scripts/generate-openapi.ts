import { z } from "zod";
import {
  errorEnvelope,
  evidenceMaxBytes,
  evidenceMime,
} from "../supabase/functions/_shared/contracts.ts";
import {
  type Operation,
  operations,
  parameterExamples,
} from "../supabase/functions/_shared/operations.ts";

function schema(value: z.ZodType, io: "input" | "output") {
  const { $schema: _dialect, ...properties } = z.toJSONSchema(value, {
    io,
    target: "draft-2020-12",
    unrepresentable: "throw",
  });
  return properties;
}

const errors: Record<number, [string, string]> = {
  400: ["validation_failed", "The input does not match the API contract."],
  401: ["authentication_required", "A valid staff access token is required."],
  403: ["forbidden", "Access to this resource is denied."],
  404: ["not_found", "The API route was not found."],
  405: ["method_not_allowed", "The method is not allowed."],
  409: ["state_conflict", "The operation conflicts with existing data or state."],
  413: ["body_too_large", "The request body exceeds the size limit."],
  415: ["unsupported_evidence", "The file signature does not match its content type."],
  429: ["rate_limited", "Too many requests. Try again later."],
  500: ["internal_error", "An unexpected error occurred."],
  503: ["upstream_unavailable", "A backing service is temporarily unavailable."],
};

function errorResponse(status: number) {
  const [code, message] = errors[status];
  return {
    description: message,
    ...(status === 429 || status === 503
      ? {
        headers: {
          "Retry-After": { schema: { type: "integer" }, description: "Seconds until retry." },
        },
      }
      : {}),
    content: {
      "application/json": {
        schema: { $ref: "#/components/schemas/Error" },
        example: { error: { code, message }, request_id: "00000000-0000-4000-8000-000000000001" },
      },
    },
  };
}

function spec(op: Operation) {
  const parameters: object[] = [];
  for (const [location, source] of [["path", op.params], ["query", op.query]] as const) {
    if (!source) continue;
    const converted = schema(source, "input");
    for (const [name, property] of Object.entries(converted.properties ?? {})) {
      parameters.push({
        name,
        in: location,
        required: location === "path" || Boolean(converted.required?.includes(name)),
        schema: property,
        example: parameterExamples[name],
      });
    }
  }
  if (op.access === "browser") {
    parameters.push({
      name: "Origin",
      in: "header",
      required: true,
      description: "The configured website origin. Browsers send it automatically.",
      schema: { type: "string", format: "uri" },
      example: "https://honey.example",
    });
  }
  const requiresCookie = ["recordExposure", "submitSample"].includes(op.id);
  const security = op.access === "staff"
    ? [{ StaffBearer: [] }]
    : requiresCookie
    ? [{ VisitorCookie: [] }]
    : [];
  const responseStatus = op.status ?? 200;
  const errorsForOperation = [
    400,
    403,
    404,
    405,
    500,
    503,
    ...(op.access === "staff" ? [401] : [429]),
    ...(op.method !== "GET" ? [409] : []),
    ...(op.binary || op.body ? [413, 415] : []),
  ];
  if (op.body) op.body.parse(op.requestExample);
  op.response.parse(op.responseExample);
  const examples = op.id === "lookupPassport"
    ? {
      examples: {
        registered: { value: op.responseExample },
        unknown: { value: { status: "unknown" } },
      },
    }
    : { example: op.responseExample };
  return {
    operationId: op.id,
    tags: [op.path.split("/")[1]],
    summary: op.summary,
    security,
    ...(parameters.length ? { parameters } : {}),
    ...(op.body
      ? {
        requestBody: {
          required: true,
          content: {
            "application/json": { schema: schema(op.body, "input"), example: op.requestExample },
          },
        },
      }
      : {}),
    ...(op.binary
      ? {
        requestBody: {
          required: true,
          description:
            `Send one raw file of at most ${op.maxBytes ?? evidenceMaxBytes} bytes.${op.query ? ' Choose kind in the query.' : ''}`,
          content: Object.fromEntries((op.binaryTypes ?? evidenceMime.options).map((mime) => [mime, {
            schema: { type: "string", format: "binary" },
          }])),
        },
      }
      : {}),
    responses: {
      [responseStatus]: {
        description: "Successful response.",
        headers: {
          "Cache-Control": { schema: { type: "string", const: "no-store" } },
          "X-Request-ID": { schema: { type: "string", format: "uuid" } },
          ...(["assignVariant", "recordScan"].includes(op.id)
            ? {
              "Set-Cookie": {
                description: "A visitor cookie when there is no valid one.",
                schema: { type: "string" },
              },
            }
            : {}),
        },
        content: { "application/json": { schema: schema(op.response, "output"), ...examples } },
      },
      ...Object.fromEntries(errorsForOperation.map((status) => [
        status,
        { $ref: `#/components/responses/Error${status}` },
      ])),
    },
  };
}

const paths: Record<string, Record<string, object>> = {};
for (const operation of Object.values(operations)) {
  (paths[operation.path] ??= {})[operation.method.toLowerCase()] = spec(operation);
}
const document = {
  openapi: "3.1.0",
  info: { title: "Naba Al-Safa Honey Passport API", version: "1.0.0" },
  servers: [
    { url: "/api/v1", description: "Same-origin website proxy" },
    { url: "/functions/v1/api/v1", description: "Direct Supabase gateway for staff clients" },
  ],
  paths,
  components: {
    schemas: { Error: schema(errorEnvelope, "output") },
    responses: Object.fromEntries(
      Object.keys(errors).map((status) => [
        `Error${status}`,
        errorResponse(Number(status)),
      ]),
    ),
    securitySchemes: {
      StaffBearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      VisitorCookie: {
        type: "apiKey",
        in: "cookie",
        name: "__Host-honey_visitor",
        description: "Issued automatically on HTTPS. Loopback development uses honey_visitor.",
      },
    },
  },
};
const target = new URL("../docs/openapi.json", import.meta.url);
const json = JSON.stringify(document, null, 2) + "\n";
if (Deno.args.includes("--check")) {
  if ((await Deno.readTextFile(target)).replaceAll("\r\n", "\n") !== json) {
    throw new Error("OpenAPI drift detected. Regenerate docs/openapi.json.");
  }
} else {
  await Deno.writeTextFile(target, json);
}
