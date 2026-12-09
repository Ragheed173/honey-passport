# Database architecture

## Entity relationships

```mermaid
erDiagram
    AUTH_USERS ||--o{ STAFF_MEMBERSHIPS : joins
    PRODUCERS ||--o{ STAFF_MEMBERSHIPS : authorizes
    PRODUCERS ||--o{ BATCHES : owns
    BATCHES ||--o{ BATCH_ATTACHMENTS : contains
    PRODUCERS ||--o{ BEEKEEPER_PROFILES : owns
    BEEKEEPER_PROFILES ||--o{ BEEKEEPER_PORTRAITS : uploads
    BEEKEEPER_PROFILES ||--o{ BEEKEEPER_CONSENTS : snapshots
    BATCHES ||--o{ BEEKEEPER_CONSENTS : approves
    BATCHES ||--o| BATCH_BEEKEEPERS : selects
    BEEKEEPER_CONSENTS ||--o| BATCH_BEEKEEPERS : freezes
    BATCHES ||--o{ CODE_ISSUANCES : receives
    AUTH_USERS o|--o{ CODE_ISSUANCES : requests
    CODE_ISSUANCES ||--|{ PACKAGE_CODES : generates
    PACKAGE_CODES ||--o{ SCAN_EVENTS : records
    PRODUCERS ||--o{ EXPERIMENTS : versions
    EXPERIMENTS ||--o{ VARIANTS : defines
    EXPERIMENTS ||--o{ EXPOSURES : allocates
    VARIANTS ||--o{ EXPOSURES : serves
    EXPOSURES ||--o| SAMPLE_REQUESTS : converts
    SAMPLE_REQUESTS ||--|| SAMPLE_CONTACTS : stores
```

## Data dictionary

All application tables reside in `honey`, which is outside the Supabase Data API's exposed schemas. IDs are UUIDs unless otherwise stated. Timestamps use `timestamptz` and date-only production fields use `date`.

| Table | Main fields | Rules |
| --- | --- | --- |
| `producers` | `id`, `slug`, `name_ar`, `name_en`, `created_at` | Unique lowercase route slug. Staff memberships provide access. |
| `staff_memberships` | `producer_id`, `user_id`, `role`, `created_at` | One role per Auth user per producer. A user may belong to multiple producers. |
| `batches` | `id`, `producer_id`, `batch_number`, Arabic product, origin and notes, harvest and pack dates, status and lifecycle timestamps | Batch number unique within producer. Drafts can be edited. Published batches can be archived. |
| `batch_attachments` | `id`, `producer_id`, `batch_id`, `kind`, `content_type`, generated `object_path`, creation and publication timestamps | Composite foreign key enforces batch tenancy. A published batch can show multiple photos and at most one report. An object may be reserved or uploaded without being published. |
| `code_issuances` | `id`, `producer_id`, `batch_id`, `request_id`, `requested_by`, `quantity`, `created_at` | Idempotency key unique within producer. One operation issues 1–500 codes. |
| `package_codes` | `id`, `issuance_id`, `batch_id`, `package_number`, `code`, `created_at` | Codes contain 192 random bits encoded as 48 lowercase hex characters. The batch must match the issuance. Package numbers are ordered within an issuance. |
| `scan_events` | `package_code_id`, `scan_id`, `is_first`, `scanned_at` | Unique event ID per code. A partial unique index permits one first scan per code. |
| `experiments` | `id`, `producer_id`, integer `version`, `status`, creation, start and close timestamps | Unique producer and version. At most one active version per producer. Activation closes the previous version atomically. |
| `variants` | `id`, `experiment_id`, `slot`, `theme`, `headline_ar`, `body_ar` | Active and closed versions have frozen copy. Each active version has slots A, B, C and one of each theme. |
| `exposures` | `id`, `experiment_id`, `variant_id`, `visitor_id`, `assigned_at`, `exposed_at` | One assignment per visitor per experiment version. Nullable exposure time distinguishes assignment from a rendered impression. |
| `trust_responses` | `exposure_id`, `before_score`, `before_at`, `after_score`, `after_at` | At most one row per exposure: the visitor's 1-7 trust rating before and after the assigned message. No identifier other than the exposure, no free text, no direct grants. Staff only read per-variant aggregates (`honey_trust_metrics`) and only paired answers from visitors who saw the message count. |
| `sample_requests` | `id`, `exposure_id`, `request_id`, `requested_at` | One successful request per exposure. Replaying the same key with the same contact payload returns the original ID. |
| `sample_contacts` | `request_id`, `full_name`, `contact_channel`, `contact_value` | Created in the same transaction as the request. Stores either a basic email address or an internationally formatted phone number. Available to a privileged operator with a database connection. |
| `api_rate_buckets` | `scope`, HMAC `key_hash`, epoch `window_end`, `hits` | Fixed-window throttling shared across Edge instances. Stores no clear-text visitor identifiers, contacts, or codes. Operators can remove expired rows by indexed window end. |

`storage.objects` supplies uploaded-object metadata. Paths follow `producer-id/batch-id/attachment-id.extension` in the private `honey-evidence` bucket. This is a logical association with Storage. PostgreSQL does not write or delete object bytes.

## Architecture decisions

The additive [Meet the Beekeeper data dictionary](beekeepers.md#data-dictionary-and-boundaries) covers the four beekeeper tables, private portrait bucket, consent snapshots, atomic publication, and per-batch withdrawal.

- **One backend, tenant-aware from day one.** Producer IDs and composite foreign keys constrain ownership. Authenticated staff read via RLS invoker functions and write through explicitly authorized RPCs. Both producer and marketing roles can query aggregate dashboards. Marketing can see published batches but has no raw attachment, code, exposure, or contact access.
- **A printed code resolves to a record.** Lookup is passive. Recording a scan locks the package row, checks the request ID, and inserts one event. A repeat flag signals previous activity. Producer authorization protects raw stored codes and re-export. The seed's known token is exclusively for local use.
- **Publish only selected evidence.** The producer reserves an attachment ID, uploads through Storage, and selects its ID at publication. Publication checks that a corresponding object exists and freezes the selected attachments. Draft and omitted uploads remain private. Archiving stops new public lookups. Previously minted signed URLs expire according to the backend's configured TTL.
- **Measure trust, not only sample requests.** Assignment is random, so the difference between the answers after and before a message (its trust lift) can be compared across messages. The statistics live in `supabase/functions/_shared/stats.ts`: a uniform Beta prior for conversion, a normal approximation for the mean lift, and seeded Monte Carlo for the probability that each message is best. No winner is named below 30 paired answers per message. The scores are an aggregate research signal from a small, self-selected sample and are not stored with contact data.
- **Use an experiment version as the analysis boundary.** A trusted operator inserts a new draft and three variants for copy changes. Activation locks the producer, validates the new version, and rotates traffic in one transaction. Assignment is random and sticky within a version. Only recorded exposures count as visitors. A new version uses new assignments and its own metrics.
- **One sample per visitor per version.** A browser visitor ID is an opaque UUID issued by the web backend. The same person using different devices or clearing browser state may appear more than once. Contact information is segregated and dashboard metrics contain aggregates. The product team still needs to define a contact retention and fulfillment process.
- **Index the application access paths.** Indexes cover producer batch paging, issuance exports, the token lookup, scan counts by code and time, experiment assignment, and the aggregation join. No participant-level location or fingerprint is collected by the schema.
- **Use the default PostgreSQL `READ COMMITTED` isolation for API transactions.** Row locks and uniqueness constraints handle competing requests at this level. If a higher isolation level reports a serialization failure, retry the entire transaction with the same operation ID.
