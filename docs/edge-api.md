# Edge API integration

The `api` TypeScript Edge Function serves the versioned [OpenAPI 3.1 contract](openapi.json). Its handler accepts both the website's canonical `/api/v1` and Supabase's direct `/functions/v1/api/v1` path. [Shared payload schemas](../supabase/functions/_shared/contracts.ts) can be imported by TypeScript clients with Zod 4. The [operation catalog](../supabase/functions/_shared/operations.ts) drives runtime validation and OpenAPI generation.

## Website and staff access

| Client | Access |
| --- | --- |
| Passport lookup | POST JSON `{ "code": "…" }` to `/api/v1/passports/lookup`. This operation returns the current status without recording a scan. Reading or previewing the QR page should use only this operation. |
| Explicit scan registration | POST `{ "code": "…", "scan_id": "<UUID>" }` to `/api/v1/passports/scans` after intentional visitor action. Keep the same ID for retries. HTTP 200 returns `registered`, `previously_scanned`, or `unknown`. |
| Landing | POST `{ "producer_slug": "naba-al-safa-demo" }` to `/api/v1/landing/assignment` and keep the server cookie. Record `{ "exposure_id": "<UUID>" }` with `/landing/exposures` after displaying the message. Submit the same exposure and a stable request ID to `/landing/samples`. |
| Scan history | `/passports/lookup` and `/passports/scans` return `scans: { count, first_on }`: how many scans were recorded for the code and the first day (Qatar time). The passport turns red from five scans, because one sealed jar is rarely scanned that often and a copied label usually is. |
| Verified reviews | After a recorded scan, POST `{ "code", "scan_id", "rating": 1-5, "tags": [] }` to `/api/v1/passports/reviews` with the visitor cookie and the same scan ID. Tags are up to three of `rich_taste`, `thick`, `natural`, `aroma`, `worth_price`; there is no free text. One review per jar and visitor; an identical retry replays and a different one returns 409. A scan ID that was never recorded returns 400. The response and every passport of the producer carry `reviews: { count, average, tags }`; the website shows the average only from three reviews. Budgets: 600 per minute globally, 10 per visitor and 20 per client. |
| Trust answers | After the assignment, POST `{ "exposure_id": "<UUID>", "phase": "before", "score": 1-7 }` to `/api/v1/landing/trust` **before** showing the message. After the message renders and `/landing/exposures` succeeds, send the same body with `"phase": "after"`. The visitor cookie is required. Retrying the same score is a no-op, a different score for a recorded phase returns 409, and `after` before `before` or any answer after the experiment closed returns 409. The website holds the message back until the first answer is stored. |
| Staff and the future producer app | Authenticate with Supabase Auth and send the user's access token in `Authorization: Bearer <token>`. Start with `GET /staff/producers` under the versioned prefix to discover memberships. Row-level security and the RPCs enforce role and tenant eligibility. |

For the website, proxy `/api/v1/<path>` to `https://<project-ref>.supabase.co/functions/v1/api/v1/<path>`. Keep the request method, body, `Origin` and `Cookie`, plus `Set-Cookie` on the response. Serve the web app and proxy from the same origin so the visitor cookie is first-party. Use `credentials: "same-origin"` in browser fetches. All browser write routes require the configured website `Origin`. Gateway-managed preflight can run before the function, so the cookie flow uses the first-party proxy. A native staff client can call the gateway directly with its bearer token. The handler validates these tokens through Auth. Its mixed public/private routing requires `verify_jwt = false` at the gateway, with explicit authentication on each staff route. [Supabase function authorization](https://supabase.com/docs/guides/functions/auth-headers)

## Scan and evidence semantics

- A registered code indicates a matching public record. A repeat scan is advisory. Unrecognized codes and codes tied to draft or archived batches all return only `{ "status": "unknown" }`.
- Lookup uses POST to keep the code out of the API path and query string. It can be safely repeated as a read of the passport. The independent scan POST uses the original database classification for a known event ID. A later lookup reflects the current aggregate classification.
- Public evidence links expire in five minutes. The API signs paths selected by the published passport query and only returns URLs with a source field of `producer`. The report link prompts a download. Archiving blocks fresh signing. Existing signed links expire at their issued time.
- Reserve and upload in one HTTP call with `PUT /staff/batches/{batch_id}/attachments/{attachment_id}?kind=photo` or `?kind=lab_report`. Send the raw bytes with the real `Content-Type`, using JPEG, PNG, or WebP for photos and PDF for reports. The Edge API bounds reads at 10 MiB and checks the MIME signature. Storage uses the original staff JWT and its private-bucket RLS. Immutable uploads can be retried with the same UUID, kind, type, and bytes. A conflicting replay returns 409.
- Publish by sending the IDs of up to 12 successfully uploaded attachments, including at most one report. The database checks uploaded objects and atomically publishes the selection. Reserved or omitted attachments stay private. The legacy direct Storage upload path remains available to authorized producers under bucket RLS, allowed MIME types, and the 10 MiB bucket limit. Use the Edge upload path to get byte-signature checks and deterministic retry behavior.

## Example requests

Working local read without staff credentials:

```sh
curl 'http://127.0.0.1:54321/functions/v1/api/v1/passports/lookup' \
  -H 'Content-Type: application/json' \
  -d '{"code":"dededededededededededededededededededededededede"}'
```

A sample payload uses one contact channel and one operation ID scoped to the exposure:

```json
{
  "exposure_id": "50000000-0000-4000-8000-000000000001",
  "request_id": "80000000-0000-4000-8000-000000000001",
  "full_name": "زائر تجريبي",
  "contact_channel": "phone",
  "contact_value": "+97412345678"
}
```

On success it returns an opaque `sample_id`. Metrics return one row per variant, including unique exposed visitors, unique requesting visitors, and the ratio of those counts. An empty denominator yields null. Marketing responses contain no contacts, visitor IDs or exposure IDs. Experiment versions are separate from the scan metric timestamp filter.

For QR label printing, reuse the same request ID and quantity if issuance is retried. Persist the returned `issuance_id` if the operator needs to export the group later. Export returns the original code rows and printable URL values. The client renders the QR from each `passport_url`.

## Errors and retries

### Meet the Beekeeper (additive v1 extension)

The passport may additionally contain `beekeeper: { display_name, story_ar, locality_ar, is_demo, source: "producer", portrait?: { url, expires_in: 120 } }`. Omit the entire field when no approved, published, non-withdrawn card exists. Neither lookup nor image renewal records a scan.

| Operation | Contract |
| --- | --- |
| `GET /staff/producers/{producer_id}/beekeepers` | Producer-only reusable profiles. Marketing is denied. |
| `PUT /staff/producers/{producer_id}/beekeepers/{profile_id}` | Full profile fields plus `expected_revision`. Use stable UUID and revision 0 for creation; current revision for edits. Exact retries replay. |
| `PUT /staff/beekeepers/{profile_id}/portraits/{portrait_id}` | Raw JPEG/PNG/WebP up to 5 MiB. Immutable ID/MIME/bytes; save returned ID into profile separately. |
| `GET /staff/beekeepers/{profile_id}/portraits/{portrait_id}` | Authenticated producer preview link, or null. |
| `GET /staff/batches/{batch_id}/beekeeper` | Private preview of the selected snapshot; no consent audit metadata in the HTTP response. |
| `PUT /staff/batches/{batch_id}/beekeeper` | Draft selection: `profile_id`, `expected_revision`, stable `selection_id`, `consent_confirmed:true`. To omit the card, send only `profile_id:null`. |
| `POST /staff/batches/{batch_id}/beekeeper/withdraw` | Idempotent, permanent withdrawal for that published batch. Passport stays online. |

The existing publication request accepts optional `beekeeper_selection_id` (UUID, or null for no card). The web sends it to check that the preview is still current. Legacy Android requests without it remain valid. Published cards use the consented snapshot, so reusable-profile edits cannot change them. Existing signed portrait links expire within 120 seconds after issuance; withdrawal stops fresh public signing. See [data model, lifecycle and verification setup](beekeepers.md) and the generated OpenAPI examples.

Errors return a stable `error.code` and `error.message`, with a server-generated `request_id`. Validation can include `issues` with paths and codes. Log the request ID when investigating a failure.

```json
{
  "error": {"code": "state_conflict", "message": "The operation conflicts with existing data or state."},
  "request_id": "00000000-0000-4000-8000-000000000001"
}
```

| Status | Meaning |
| --- | --- |
| 400 | Malformed input, invalid JSON or field values |
| 401 | Missing or invalid staff access token |
| 403 | Origin, tenant or role denied, or visitor cookie missing or invalid |
| 409 | Invalid lifecycle state, unavailable exposure or conflicting retry |
| 413 or 415 | Oversized or unsupported request body |
| 429 | Public quota reached. Respect `Retry-After`. |
| 503 | Transient backing service failure. Retry idempotent operations with their original identifiers. |

Scan, sample, QR issuance, exposure, upload, and publication retries preserve the original operation identity. Batch creation is constrained by the producer's unique batch number; after a lost create response, reconcile through the batch list before trying to create a new batch number. Draft replacement sends the full editable payload. Give the UI a new UUID for a genuinely new operation.

## Deployment and operation

1. Apply the database migrations to the intended Supabase project. Seed only local or staging environments.
2. Set `HONEY_WEB_ORIGIN` to the exact HTTPS website origin. Set `HONEY_STORAGE_ORIGIN` to the browser-facing Supabase project origin if it differs from `SUPABASE_URL`. Provide a securely generated `HONEY_VISITOR_SECRET` through Edge secrets. Each environment gets its own secret. Generate a second one, `HONEY_PROXY_SECRET`, and set the same value on the Edge API and on the website proxy. Behind a CDN or load balancer, also set the proxy's `HONEY_CLIENT_IP_HEADER` to the header that layer always overwrites with the real client address (for example `cf-connecting-ip`). [Supabase Edge environment variables](https://supabase.com/docs/guides/functions/secrets)
3. Deploy `api` from the project using `supabase functions deploy api`. Configure the same-origin proxy and route the website's QR page to `/p/<code>`. Keep gateway keys in the Edge runtime, and redact `/p/*` values in website ingress logs. Keep request bodies, cookies, Authorization, signed URLs and query strings out of access logs and error reporters. Application failure logs contain only the static operation ID, request ID, status and sanitized error code.
4. The fixed-window quotas are persisted across Edge instances. The defaults are 1,800 lookups per minute globally and 120 per code, 1,200 scans per minute globally and 30 per visitor plus 60 per code, 1,200 assignments, exposures and trust answers per minute each with 30 per visitor, and 300 samples per minute globally with 10 per visitor per minute and 20 per contact per hour. Visitor, code, contact and client keys are HMAC digests. When `HONEY_PROXY_SECRET` is set, every public request also spends a per-client budget per minute: 120 lookups, 60 scans, 60 assignments, 60 exposures, 60 trust answers and 20 samples. The website proxy signs the address it saw, so a caller that reaches the gateway directly cannot name another client's address; all such callers share one `direct` budget. IPv6 clients are counted by /64 prefix. Without the secret, the Edge API logs `proxy_secret_missing` at start-up and only the global budgets apply. A request refused by any budget spends none of the others, because the database rolls back all of its counters, so a single abusive client or code cannot drain the shared global budget. Mobile carriers put many people behind one address, so raise the per-client constants in `public-use-cases.ts` if legitimate users are throttled. These are pilot budgets. Add edge-level controls if traffic grows or abuse comes from many addresses.
5. Purge expired rate windows periodically with a privileged maintenance job. For example:

```sql
delete from honey.api_rate_buckets
where window_end < extract(epoch from now() - interval '1 day');
```

Run `npm run api:check` and `npm run api:spec:check` after contract changes. The HTTP integration test uses real local Auth users, database fixtures and Storage objects and removes its fixture data after execution.

## Passport assistant

`POST /passports/ask` takes `{ code, question }` (question 2-300 characters) and returns `{ answer }`. It needs the website origin like scans and reviews do, and is throttled per client (10 a minute), per jar (30 a minute) and globally (300 a minute), because every call costs a model request.

The model receives only the published batch fields, the scan and review counts, and the question. It never receives attachments, storage paths, contact details or internal IDs. Unknown codes are answered without calling the model. Set `HONEY_AI_API_KEY` (and optionally `HONEY_AI_BASE_URL` and `HONEY_AI_MODEL`) in `supabase/functions/.env`; any OpenAI-compatible chat endpoint works, and the default is Google's free Gemini tier. Without a key, or when the model fails, the API returns 503 `assistant_unavailable` and hides the provider's error.
