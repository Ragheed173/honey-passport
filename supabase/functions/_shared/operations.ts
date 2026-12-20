import { z } from "zod";
import * as c from "./contracts.ts";

export interface Operation {
  id: string;
  method: "GET" | "POST" | "PUT";
  path: string;
  summary: string;
  access: "public" | "browser" | "staff";
  status?: 200 | 201;
  params?: z.ZodType;
  query?: z.ZodType;
  body?: z.ZodType;
  binary?: boolean;
  binaryTypes?: readonly string[];
  maxBytes?: number;
  response: z.ZodType;
  requestExample?: unknown;
  responseExample: unknown;
}

const example = {
  producer_id: "10000000-0000-4000-8000-000000000001",
  batch_id: "20000000-0000-4000-8000-000000000001",
  issuance_id: "30000000-0000-4000-8000-000000000001",
  experiment_id: "40000000-0000-4000-8000-000000000001",
  exposure_id: "50000000-0000-4000-8000-000000000001",
  attachment_id: "60000000-0000-4000-8000-000000000001",
  scan_id: "70000000-0000-4000-8000-000000000001",
  request_id: "80000000-0000-4000-8000-000000000001",
  sample_id: "90000000-0000-4000-8000-000000000001",
  code: "de".repeat(24),
  since: "2026-11-01T00:00:00Z",
  limit: "50",
  before_updated_at: "2026-11-11T09:00:00Z",
  before_id: "20000000-0000-4000-8000-000000000001",
  kind: "photo",
  profile_id: "a0000000-0000-4000-8000-000000000001",
  portrait_id: "a0000000-0000-4000-8000-000000000002",
};

const batchInput = {
  batch_number: "DEMO-001",
  product_name_ar: "عسل السدر الفلسطيني",
  origin_ar: "فلسطين",
  harvested_on: "2026-09-01",
  packed_on: "2026-09-14",
  public_notes_ar: null,
};
const batch = {
  ...batchInput,
  id: example.batch_id,
  producer_id: example.producer_id,
  status: "draft",
  created_at: "2026-11-11T09:00:00Z",
  updated_at: "2026-11-11T09:00:00Z",
  published_at: null,
  archived_at: null,
};
const producer = { name_ar: "نبع الصفا للتجربة", name_en: "Naba Al-Safa (demo)" };
const evidence = {
  id: example.attachment_id,
  batch_id: example.batch_id,
  kind: "photo",
  content_type: "image/png",
  published_at: null,
};
const codes = {
  issuance_id: example.issuance_id,
  packages: [{
    package_number: 1,
    code: example.code,
    passport_url: `https://honey.example/p/${example.code}`,
  }],
};
const variant = {
  exposure_id: example.exposure_id,
  experiment_id: example.experiment_id,
  version: 1,
  slot: "A",
  theme: "origin",
  headline_ar: "تجريبي · عسل سدر من فلسطين",
  body_ar: "تعرّف على منشأ العسل.",
};

export const parameterExamples: Record<string, string> = example;

const beekeeperInput = { expected_revision: 0, display_name: "سليم · شخصية خيالية للتجربة",
  story_ar: "قصة خيالية توضح طريقة عرض حكاية مربّي الدفعة، وليست بيانات نحّال حقيقي.",
  locality_ar: "فلسطين · موقع تجريبي", portrait_id: null, is_demo: true };
const { expected_revision: _expectedRevision, ...beekeeperExampleFields } = beekeeperInput;
const beekeeperProfile = { ...beekeeperExampleFields, id: example.profile_id, producer_id: example.producer_id,
  revision: 1, created_at: example.since, updated_at: example.since };

export const operations = {
  lookup: {
    id: "lookupPassport",
    method: "POST",
    path: "/passports/lookup",
    access: "public",
    summary:
      "Read a passport without recording a scan. The code is in the body instead of the access-log path.",
    body: c.codeInput,
    response: c.passport,
    requestExample: { code: example.code },
    responseExample: {
      status: "registered",
      scans: { count: 0, first_on: null },
      reviews: { count: 12, average: 4.58, tags: [{ tag: "rich_taste", count: 9 }, { tag: "thick", count: 7 }] },
      producer,
      batch: {
        number: batchInput.batch_number,
        product_name_ar: batchInput.product_name_ar,
        origin_ar: batchInput.origin_ar,
        harvested_on: batchInput.harvested_on,
        packed_on: batchInput.packed_on,
        notes_ar: null,
      },
      attachments: [],
    },
  },
  scan: {
    id: "recordScan",
    method: "POST",
    path: "/passports/scans",
    access: "browser",
    summary:
      "Record an explicit scan. Reuse the scan ID on retries to replay the original classification.",
    body: c.scanInput,
    response: c.scanResult,
    requestExample: { code: example.code, scan_id: example.scan_id },
    responseExample: { status: "previously_scanned", scans: { count: 3, first_on: "2026-12-01" } },
  },
  ask: {
    id: "askPassport",
    method: "POST",
    path: "/passports/ask",
    access: "browser",
    summary:
      "Ask a short question about a jar in Arabic. An AI model answers only from the passport's published fields (producer, batch, dates, scan and review counts) and says so when the passport does not hold the answer. Returns 503 assistant_unavailable until the operator configures a model key.",
    body: c.askInput,
    response: c.askResult,
    requestExample: { code: example.code, question: "متى تم حصاد هذا العسل؟" },
    responseExample: { answer: "حُصد هذا العسل في ١ سبتمبر ٢٠٢٦ وعُبّئ في ١٤ سبتمبر ٢٠٢٦." },
  },
  review: {
    id: "recordReview",
    method: "POST",
    path: "/passports/reviews",
    access: "browser",
    summary:
      "Rate a jar after recording a scan of it: 1-5 stars and up to three fixed descriptions. Requires the visitor cookie and the scan ID. One review per jar and visitor; an identical retry replays, a different one conflicts. Returns the producer's updated summary.",
    body: c.reviewInput,
    response: c.reviewResult,
    requestExample: { code: example.code, scan_id: example.scan_id, rating: 5, tags: ["rich_taste", "thick"] },
    responseExample: {
      recorded: true,
      reviews: { count: 13, average: 4.62, tags: [{ tag: "rich_taste", count: 10 }, { tag: "thick", count: 8 }] },
    },
  },
  assign: {
    id: "assignVariant",
    method: "POST",
    path: "/landing/assignment",
    access: "browser",
    summary:
      "Set or reuse a signed visitor cookie and return the sticky variant for the active version.",
    body: c.assignmentInput,
    response: c.assignment,
    requestExample: { producer_slug: "naba-al-safa-demo" },
    responseExample: { variant },
  },
  expose: {
    id: "recordExposure",
    method: "POST",
    path: "/landing/exposures",
    access: "browser",
    summary: "Record that the assigned message rendered. Requires the visitor cookie. Idempotent.",
    body: c.exposureInput,
    response: c.exposureResult,
    requestExample: { exposure_id: example.exposure_id },
    responseExample: { recorded: true },
  },
  trust: {
    id: "recordTrust",
    method: "POST",
    path: "/landing/trust",
    access: "browser",
    summary:
      "Record the visitor's 1-7 trust answer before or after the assigned message. Requires the visitor cookie. Idempotent; a different score for a recorded phase conflicts.",
    body: c.trustInput,
    response: c.trustResult,
    requestExample: { exposure_id: example.exposure_id, phase: "before", score: 4 },
    responseExample: { recorded: true },
  },
  sample: {
    id: "submitSample",
    method: "POST",
    path: "/landing/samples",
    access: "browser",
    summary:
      "Request one sample per recorded exposure. Requires the visitor cookie. Retry with unchanged input and request ID.",
    body: c.sampleInput,
    response: c.sampleResult,
    requestExample: {
      exposure_id: example.exposure_id,
      request_id: example.request_id,
      full_name: "زائر تجريبي",
      contact_channel: "email",
      contact_value: "demo@example.invalid",
    },
    responseExample: { sample_id: example.sample_id },
  },
  producers: {
    id: "listStaffProducers",
    method: "GET",
    path: "/staff/producers",
    access: "staff",
    summary: "List producers accessible to the authenticated user.",
    response: z.array(c.staffProducer),
    responseExample: [{
      ...producer,
      id: example.producer_id,
      slug: "naba-al-safa-demo",
      created_at: example.since,
    }],
  },
  batches: {
    id: "listBatches",
    method: "GET",
    path: "/staff/producers/{producer_id}/batches",
    access: "staff",
    summary:
      "Page batches visible to staff. Default page size is 50. Send both cursor fields together.",
    params: c.producerParams,
    query: c.batchPageQuery,
    response: z.object({
      items: z.array(c.batch),
      next_cursor: z.object({ before_updated_at: c.timestamp, before_id: c.uuid }).nullable(),
    }),
    responseExample: { items: [batch], next_cursor: null },
  },
  create: {
    id: "createBatch",
    method: "POST",
    path: "/staff/producers/{producer_id}/batches",
    access: "staff",
    summary: "Create a draft batch as the owning producer. Packing may not precede harvest.",
    params: c.producerParams,
    body: c.batchInput,
    response: c.batch,
    status: 201,
    requestExample: batchInput,
    responseExample: batch,
  },
  update: {
    id: "replaceDraft",
    method: "PUT",
    path: "/staff/batches/{batch_id}",
    access: "staff",
    summary:
      "Replace editable draft fields as the owning producer. Omitted optional fields are set to null.",
    params: c.batchParams,
    body: c.batchInput,
    response: c.batch,
    requestExample: batchInput,
    responseExample: batch,
  },
  attachments: {
    id: "listAttachments",
    method: "GET",
    path: "/staff/batches/{batch_id}/attachments",
    access: "staff",
    summary: "List attachment metadata for the owning producer. Rows can include reserved uploads.",
    params: c.batchParams,
    response: z.array(c.attachment),
    responseExample: [evidence],
  },
  upload: {
    id: "uploadAttachment",
    method: "PUT",
    path: "/staff/batches/{batch_id}/attachments/{attachment_id}",
    access: "staff",
    summary:
      "Upload raw evidence bytes as the owning producer. Maximum 10 MiB. Identical retries reuse the immutable object.",
    params: c.attachmentParams,
    query: c.attachmentQuery,
    binary: true,
    response: c.uploadedAttachment,
    responseExample: { ...evidence, uploaded: true },
  },
  publish: {
    id: "publishBatch",
    method: "POST",
    path: "/staff/batches/{batch_id}/publish",
    access: "staff",
    summary:
      "Publish a batch with selected uploaded evidence. Up to 12 attachments and one lab report.",
    params: c.batchParams,
    body: c.publishInput,
    response: c.batch,
    requestExample: { attachment_ids: [example.attachment_id] },
    responseExample: { ...batch, status: "published", published_at: example.since },
  },
  archive: {
    id: "archiveBatch",
    method: "POST",
    path: "/staff/batches/{batch_id}/archive",
    access: "staff",
    summary: "Withdraw a published batch as the owning producer.",
    params: c.batchParams,
    response: c.batch,
    responseExample: {
      ...batch,
      status: "archived",
      published_at: example.since,
      archived_at: batch.updated_at,
    },
  },
  issue: {
    id: "issueCodes",
    method: "POST",
    path: "/staff/batches/{batch_id}/issuances",
    access: "staff",
    summary:
      "Issue 1–500 codes as the owning producer. Reuse the original request ID, batch, and quantity to retry.",
    params: c.batchParams,
    body: c.issuanceInput,
    response: c.codes,
    requestExample: { request_id: example.request_id, quantity: 1 },
    responseExample: codes,
  },
  export: {
    id: "exportCodes",
    method: "GET",
    path: "/staff/issuances/{issuance_id}/codes",
    access: "staff",
    summary:
      "Export previously issued package codes and website URLs in print order as the owning producer.",
    params: c.issuanceParams,
    response: c.codes,
    responseExample: codes,
  },
  experiments: {
    id: "listExperiments",
    method: "GET",
    path: "/staff/producers/{producer_id}/experiments",
    access: "staff",
    summary: "List the producer's experiment versions for marketing or producer staff.",
    params: c.producerParams,
    response: c.experiments,
    responseExample: [{
      id: example.experiment_id,
      status: "active",
      version: 1,
      started_at: example.since,
      closed_at: null,
    }],
  },
  variants: {
    id: "experimentMetrics",
    method: "GET",
    path: "/staff/experiments/{experiment_id}/metrics",
    access: "staff",
    summary:
      "Aggregate unique requesting and exposed visitors by variant. Conversion is a 0–1 ratio or null.",
    params: c.experimentParams,
    response: c.experimentMetrics,
    responseExample: [{
      slot: "A",
      theme: "origin",
      unique_exposed: 50,
      unique_requesting: 5,
      conversion_rate: 0.1,
    }],
  },
  trustResults: {
    id: "trustMetrics",
    method: "GET",
    path: "/staff/experiments/{experiment_id}/trust",
    access: "staff",
    summary:
      "Aggregate trust answers by variant: paired count, mean before and after, and the sum and sum of squares of the change, so clients can compute lift and its uncertainty. No row-level data.",
    params: c.experimentParams,
    response: c.trustMetrics,
    responseExample: [{
      slot: "A",
      theme: "origin",
      unique_exposed: 50,
      unique_requesting: 5,
      n_trust: 40,
      mean_before: 3.1,
      mean_after: 4.4,
      lift_sum: 52,
      lift_sum_squares: 118,
    }],
  },
  scans: {
    id: "scanMetrics",
    method: "GET",
    path: "/staff/producers/{producer_id}/metrics/scans",
    access: "staff",
    summary: "Aggregate first scans and repeated scans from a supplied timestamp for the producer.",
    params: c.producerParams,
    query: c.scansQuery,
    response: c.scanMetrics,
    responseExample: { first_scans: 42, repeat_scans: 8 },
  },
  beekeepers: {
    id: "listBeekeepers", method: "GET", path: "/staff/producers/{producer_id}/beekeepers", access: "staff",
    summary: "List reusable beekeeper profiles for producer staff only. Marketing access is denied.",
    params: c.producerParams, response: c.beekeeperProfile.array(), responseExample: [beekeeperProfile],
  },
  saveBeekeeper: {
    id: "saveBeekeeper", method: "PUT", path: "/staff/producers/{producer_id}/beekeepers/{profile_id}", access: "staff",
    summary: "Create with a stable profile UUID and expected_revision 0, or edit using the current revision. Identical retries are safe. Published snapshots are unchanged.",
    params: c.beekeeperParams, body: c.beekeeperInput, response: c.beekeeperProfile,
    requestExample: beekeeperInput, responseExample: beekeeperProfile,
  },
  uploadPortrait: {
    id: "uploadBeekeeperPortrait", method: "PUT", path: "/staff/beekeepers/{profile_id}/portraits/{portrait_id}", access: "staff",
    summary: "Upload an immutable private portrait (JPEG/PNG/WebP, 5 MiB). Retry with the original UUID, MIME and bytes; then save portrait_id on the profile.",
    params: c.portraitParams, binary: true, binaryTypes: c.portraitMime.options, maxBytes: c.portraitMaxBytes,
    response: c.uploadedPortrait, responseExample: { id: example.portrait_id, uploaded: true },
  },
  previewPortrait: {
    id: "previewBeekeeperPortrait", method: "GET", path: "/staff/beekeepers/{profile_id}/portraits/{portrait_id}", access: "staff",
    summary: "Producer-only private image preview. Returns a 120-second link or null if unavailable.",
    params: c.portraitParams, response: c.signedPortrait.nullable(), responseExample: null,
  },
  batchBeekeeper: {
    id: "getBatchBeekeeper", method: "GET", path: "/staff/batches/{batch_id}/beekeeper", access: "staff",
    summary: "Read the selected consented snapshot for producer preview. A withdrawn card has no portrait link.",
    params: c.batchParams, response: c.beekeeperSelection, responseExample: { state: "none" },
  },
  selectBeekeeper: {
    id: "selectBatchBeekeeper", method: "PUT", path: "/staff/batches/{batch_id}/beekeeper", access: "staff",
    summary: "Draft only: snapshot an exact profile revision with consent for name, story and portrait. Keep selection_id unchanged on retries. Send profile_id:null to omit the card.",
    params: c.batchParams, body: c.selectBeekeeperInput, response: c.beekeeperSelection,
    requestExample: { profile_id: example.profile_id, expected_revision: 1, selection_id: example.request_id, consent_confirmed: true },
    responseExample: { state: "draft", selection_id: example.request_id, profile_id: example.profile_id,
      profile_revision: 1, card: { display_name: beekeeperInput.display_name, story_ar: beekeeperInput.story_ar,
        locality_ar: beekeeperInput.locality_ar, is_demo: true, source: "producer" } },
  },
  withdrawBeekeeper: {
    id: "withdrawBatchBeekeeper", method: "POST", path: "/staff/batches/{batch_id}/beekeeper/withdraw", access: "staff",
    summary: "Permanently withdraw this published batch's card without archiving the passport. Idempotent. Existing signed image links expire within 120 seconds.",
    params: c.batchParams, response: c.beekeeperSelection, responseExample: { state: "none" },
  },
} as const satisfies Record<string, Operation>;
