# Backend database interface

This is the internal RPC reference. Website and mobile developers use the [versioned HTTP API](edge-api.md) and its [OpenAPI contract](openapi.json).

The Supabase Data API exposes the RPCs in `public`; the table schema stays internal. Call staff RPCs with the authenticated user's access token so the database can enforce producer membership. Call service RPCs from the trusted HTTP backend and keep service credentials in its secret store.

## Public website operations

The site uses these through its HTTP backend. Direct `anon` and `authenticated` RPC calls are denied.

| RPC | Parameters | Result |
| --- | --- | --- |
| `honey_get_passport` | `p_code text` | A JSON object containing `status`. A published match includes `producer`, `batch`, and `attachments`. |
| `honey_record_scan` | `p_code text`, `p_scan_id uuid` | `registered`, `previously_scanned`, or `unknown`. The same scan ID replays its original classification while that code remains publicly resolvable. |
| `honey_assign_variant` | `p_producer_slug text`, `p_visitor_id uuid` | Zero or one row with `exposure_id`, `experiment_id`, `version`, `slot`, `theme`, `headline_ar`, and `body_ar`. Zero rows means no active experiment. |
| `honey_record_exposure` | `p_exposure_id uuid`, `p_visitor_id uuid` | Boolean. A recorded matching exposure returns true on retries. |
| `honey_submit_sample` | `p_exposure_id uuid`, `p_visitor_id uuid`, `p_request_id uuid`, `p_full_name text`, `p_contact_channel email or phone`, `p_contact_value text` | Sample request UUID. The exposure must have been recorded. A new submission requires an active experiment. A completed retry still works after rollover. |

Passport projection:

```json
{
  "status": "registered",
  "producer": {"name_ar": "نبع الصفا للتجربة", "name_en": "Naba Al-Safa (demo)"},
  "batch": {
    "number": "DEMO-001",
    "product_name_ar": "عسل السدر الفلسطيني",
    "origin_ar": "فلسطين",
    "harvested_on": "2026-09-01",
    "packed_on": "2026-09-14",
    "notes_ar": "بيانات تجريبية للعرض"
  },
  "attachments": []
}
```

- Map a scan visit to a user-initiated HTTP POST with an opaque UUID. Use lookup for previews and passive requests. The response from the scan POST represents that event, while lookup reflects the most recently committed overall state. Apply rate limits at the HTTP layer.
- For each returned attachment, read `kind`, `content_type`, and `object_path`, sign only that returned path in `honey-evidence`, and replace the path with a short-lived URL in the browser response. Re-run lookup before issuing a fresh URL. Sign after the published match and keep signed URLs out of public caches. The bucket itself stays private.
- Issue a server-controlled random visitor UUID and retain it in a protected first-party cookie. Resolve the visitor ID from that cookie on assignment, exposure, and sample submission. Record exposure when the message appears. Use the same submission UUID for each retry and submit one selected contact channel.
- For malformed input use a client error such as HTTP 400. Map SQLSTATE `42501` to authorization failure, `55000` to an invalid lifecycle state, and `23505` to a uniqueness conflict. For `22023` use the explicit RPC message to distinguish payload validation from idempotency conflicts. Sanitize database errors before returning them. Leave contacts and raw package codes out of request logs.

## Authenticated staff operations

The [beekeeper extension](beekeepers.md) adds producer-only profile, portrait, selection and withdrawal RPCs. `honey_staff_beekeepers`, `honey_save_beekeeper`, `honey_prepare_portrait`, `honey_staff_portrait`, `honey_staff_batch_beekeeper`, `honey_select_beekeeper`, `honey_withdraw_beekeeper` and `honey_publish_batch_reviewed` are callable only as authenticated staff and independently check producer membership. `honey_get_beekeeper(p_code text)` is service-only, returns null for ineligible cards, and returns only public text plus a private portrait path for server signing. The Edge API removes that path, uses a 120-second signed URL, and rechecks eligibility. Full argument definitions are in migration `20261204000100_beekeepers.sql`; HTTP clients use [the versioned contract](edge-api.md#meet-the-beekeeper-additive-v1-extension).

| RPC | Parameters | Permissions and result |
| --- | --- | --- |
| `honey_staff_producers` | None | Both staff roles. Lists producers for the caller's memberships. |
| `honey_staff_batches` | `p_producer_id uuid`, optional `p_limit integer`, `p_before_updated_at timestamptz`, `p_before_id uuid` | Producer reads own batches; marketing reads published batches. Page after the last returned pair `(updated_at, id)` and pass both cursor fields together. |
| `honey_staff_attachments` | `p_batch_id uuid` | Owning producer. Lists reserved and published attachment metadata. |
| `honey_create_batch` | `p_producer_id uuid`, `p_batch_number text`, `p_product_name_ar text`, `p_origin_ar text`, optional `p_harvested_on date`, `p_packed_on date`, `p_public_notes_ar text` | Producer. Creates and returns a draft row. |
| `honey_update_draft` | Same fields as create, replacing `p_producer_id` with `p_batch_id uuid` | Owning producer. Replaces the editable draft fields. Omitted optional fields become null. |
| `honey_prepare_attachment` | `p_batch_id uuid`, `p_attachment_id uuid`, `p_kind photo or lab_report`, `p_content_type text` | Producer. Returns the reserved path for a draft. Retry with the same attachment ID and payload. |
| `honey_publish_batch` | `p_batch_id uuid`, optional `p_attachment_ids uuid[]` | Producer. Atomically publishes the batch and selected uploaded evidence. An empty list publishes without evidence. Retry with the same selection. |
| `honey_archive_batch` | `p_batch_id uuid` | Producer. Withdraws a published batch and preserves history. |
| `honey_issue_codes` | `p_batch_id uuid`, `p_request_id uuid`, `p_quantity integer` | Producer. Returns `issuance_id`, `package_number`, and `code` rows in print order. Retries with the same request ID, batch, and quantity replay the original codes. |
| `honey_export_codes` | `p_issuance_id uuid` | Owning producer. Returns the existing code rows. Store the issuance ID with the print job. Encode `https://<web-host>/p/<code>` on labels. |
| `honey_scan_metrics` | `p_producer_id uuid`, `p_since timestamptz` | Both staff roles. Returns aggregate `first_scans` and `repeat_scans` for the requested interval through now. |
| `honey_staff_experiments` | `p_producer_id uuid` | Both staff roles. Returns version and lifecycle metadata in descending version order. |
| `honey_experiment_metrics` | `p_experiment_id uuid` | Both staff roles. Returns one row per variant with slot, theme, unique exposed visitors, unique requesting visitors, and a 0–1 conversion rate. A zero denominator returns null. |

Upload bytes with the user's Storage session to the exact reserved path, with `upsert: false` and the declared MIME type. Supported photos are JPEG, PNG, or WebP. Lab reports are PDF. The bucket limit is 10 MiB per object. Select attachments only after Storage confirms the upload. If the uploader loses the response, verify the object at the same path before re-uploading. Reserve a new ID to replace an incorrect draft upload and omit the previous ID from the selected evidence.

## Trusted experiment operations

Create draft experiment versions and their three variants through a privileged SQL connection. Call `honey_activate_experiment(p_experiment_id uuid)` as the service role or the database operator. The callable interface leaves experimentation configuration to trusted operators. Clients may continue reading historical metrics after a rollover.

## Reference material

- [Supabase database functions](https://supabase.com/docs/guides/database/functions)
- [Supabase Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [Supabase Storage access control](https://supabase.com/docs/guides/storage/security/access-control)
