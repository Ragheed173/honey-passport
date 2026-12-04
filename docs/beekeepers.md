# Meet the Beekeeper

The producer selects an optional beekeeper in `/producer`, previews the exact approved card, and publishes it with the draft. The customer sees that snapshot below batch details on `/p/:code`. No changes to QR URLs, scan recording or the Android batch payload are required.

## Producer interaction

1. Save a batch draft. In **مربّي الدفعة**, choose an existing profile or **إضافة مربّي جديد**.
2. Enter a name (1–100 characters), Arabic story (1–800), optional locality (1–120) and optional portrait. Files must be JPEG, PNG or WebP, no larger than 5 MiB. Safari can select a photo or file; unsupported HEIC has Arabic instructions to export JPEG or choose PNG. There is no camera permission requirement.
3. Preview the card and confirm permission for the name, story and chosen image. Fictional demo profiles instead require an explicit declaration that they are fictional and authorized for demonstration. Consent and its account/timestamp are private.
4. Approve the batch-specific card; review the publication confirmation which explicitly names the public profile. Selecting no beekeeper remains supported.
5. For an already published batch, **سحب بطاقة المربّي من العرض العام** permanently hides that batch's card. The passport, evidence, codes and scans remain available. Other batches are unaffected. This is intentionally not a global withdrawal of every appearance of a profile.

Editing a reusable profile does not update an already approved draft or published card. On a draft, **مراجعة نسخة الملف الأحدث** lets the producer preview and consent to the updated version explicitly. New unsaved edits/selection block publication in the web portal. A separate browser's selection change is also rejected by the database when the reviewed selection ID does not match.

## Data dictionary and boundaries

| Table | Responsibility and important columns |
| --- | --- |
| `honey.beekeeper_profiles` | Reusable producer-owned profile. `display_name`, `story_ar`, nullable `locality_ar`, `is_demo`, nullable `portrait_id`, positive optimistic `revision`, creation/update timestamps. Client-generated `id` permits safe creation retries. |
| `honey.beekeeper_portraits` | Immutable reservations with a producer/profile composite FK, MIME and opaque storage path. Replacing a portrait creates another ID; old snapshots keep their original image. |
| `honey.beekeeper_consents` | Immutable batch-specific snapshot of the public fields, profile revision, portrait, server confirmation time and `auth.uid()`. Historical approvals remain private after detachment or withdrawal. Staff deletion sets the account reference to null, preserving the audit event. |
| `honey.batch_beekeepers` | One optional selected consent per batch. Composite FKs enforce producer + batch + consent ownership. `published_at` is set by the batch publication transaction; `withdrawn_at/by` override public eligibility. |

```mermaid
erDiagram
  producers ||--o{ beekeeper_profiles : owns
  beekeeper_profiles ||--o{ beekeeper_portraits : uploads
  beekeeper_profiles ||--o{ beekeeper_consents : snapshots
  batches ||--o{ beekeeper_consents : approvals
  batches ||--o| batch_beekeepers : selects
  beekeeper_consents ||--o| batch_beekeepers : freezes
  beekeeper_portraits |o--o{ beekeeper_consents : retains
```

All four tables have RLS enabled and no client write grants. Producer-only reads and security-definer RPCs use the existing `honey.require_producer`, fixed empty search paths and qualified names. Marketing users cannot read profiles/consents or mutate the association. Anonymous users have no table, RPC or Storage permissions for these objects. Every cross-resource relation uses composite foreign keys, not an API-only ownership check. The private `honey-portraits` bucket allows only producer-owned reserved INSERT/SELECT; overwrite and deletion are denied to clients.

The existing batch publication RPC is unchanged. An AFTER status trigger publishes the approved snapshot in its transaction and checks the image still exists. Selection, publication and withdrawal serialize on the same batch row. The web API's optional `beekeeper_selection_id` calls a wrapper that also verifies the exact previewed selection. Old Android callers that omit the field keep their original behavior; optional beekeeper JSON is ignored by older response parsers.

## Public image lifecycle

The Edge API first resolves a known published code, then reads the eligible beekeeper projection. It signs an eligible portrait for **120 seconds** and rechecks eligibility after Storage responds. The public shape allows only name, story, locality, demo flag, source and optional signed image. Consent, staff IDs, profile IDs and storage paths are excluded from JSON; the signed URL contains only an opaque media identifier. No contact or apiary-coordinate fields are introduced. Loading/renewing the card or its image never invokes scan recording.

Withdrawal prevents subsequent card retrieval and fresh public image signing. A signed URL issued before withdrawal (including an in-flight request) can still be fetched until its 120-second expiry. Already downloaded images, screenshots and browser-rendered content cannot be recalled. Staff retain authenticated private access for administration. Reusing an image in another non-withdrawn published batch keeps that other card eligible. Private images use `Cache-Control: no-store` on upload; API responses are also no-store. The web card replaces an expired/broken image with a readable fallback and a button to repeat passive passport lookup.

Supabase references: [private Storage access control](https://supabase.com/docs/guides/storage/security/access-control), [signed URL lifetime](https://supabase.com/docs/reference/javascript/storage-from-createsignedurl).

## Rollout, seed and maintenance

Apply `20261204000100_beekeepers.sql`, deploy the Edge function, then the web build. There are no destructive schema changes or new environment variables. Rolling the web back leaves the additive backend intact. Do not drop the tables after profiles have been created.

`supabase/demo-beekeepers.sql` is automatically included by local reset and can be explicitly applied to a demo environment. It contains two labeled fictional text profiles, no real portrait or false personal consent. It never rewrites an existing profile or publishes a card. Browser/integration tests generate their own clearly labeled synthetic records and a tiny placeholder PNG; those are removed afterward.

Pilot assumptions: the producer directory is small, so its profile list is not yet paginated. Withdrawal is per batch and irreversible through the API. Keep withdrawn snapshots/consents privately for the producer's record; any future retention/purge job must first identify references from *all* published snapshots and remove actual objects through Storage, not by deleting `storage.objects` rows. No maps, timeline, loyalty, new account system or independent identity verification are included.

## Repeatable verification

Use a migrated, seeded **local or disposable** Supabase database. Never run the fixture suite against a populated customer database. Set `HONEY_TEST_API` (Auth/Storage origin), `HONEY_TEST_ANON`, `HONEY_TEST_SERVICE`, `HONEY_TEST_DATABASE_URL`, and `HONEY_TEST_WEB_ORIGIN`. Optional `HONEY_TEST_EDGE` points to a standalone Deno handler; otherwise the Supabase gateway is used. Do not commit credentials.

```sh
node --test tests/beekeepers.test.cjs
# Also exercise real signed-token expiration (takes about two minutes):
HONEY_TEST_EXPIRY=1 node --test tests/beekeepers.test.cjs
```

The browser suite additionally needs Playwright with WebKit installed (`HONEY_TEST_PLAYWRIGHT` may identify an installed module), the running web app, and the test-only raw-byte fault proxy described in `tests/beekeeper-fault-proxy.cjs`. Set `HONEY_TEST_FAULT_PROXY` to its origin and proxy the dev app's `/api/v1` requests through it; the proxy forwards to `HONEY_TEST_EDGE`. It drops one successful portrait response on demand to test safe retries without altering WebKit upload bytes. Never deploy this proxy. Run `node tests/beekeepers-browser.cjs`. Screenshots go to `HONEY_TEST_SCREENSHOTS`.
