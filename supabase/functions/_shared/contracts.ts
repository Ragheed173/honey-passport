import { z } from "zod";

export const uuid = z.uuid();
export const timestamp = z.iso.datetime({ offset: true });
export const slug = z.string().regex(/^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/);
export const packageCode = z.string().regex(/^[0-9a-f]{48}$/);
export const attachmentKind = z.enum(["photo", "lab_report"]);
export const evidenceMime = z.enum(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
export const evidenceMaxBytes = 10 * 1024 * 1024;
export const evidenceTtlSeconds = 300;
export const portraitTtlSeconds = 120;
export const portraitMaxBytes = 5 * 1024 * 1024;
export const portraitMime = z.enum(["image/jpeg", "image/png", "image/webp"]);
export const signedPortrait = z.object({ url: z.url(), expires_in: z.literal(portraitTtlSeconds) });
export const publicBeekeeper = z.object({
  display_name: z.string(), story_ar: z.string(), locality_ar: z.string().nullable(),
  is_demo: z.boolean(), source: z.literal("producer"), portrait: signedPortrait.optional(),
});
export const beekeeperFields = z.strictObject({
  display_name: z.string().trim().min(1).max(100),
  story_ar: z.string().trim().min(1).max(800),
  locality_ar: z.string().trim().min(1).max(120).nullable(),
  is_demo: z.boolean(), portrait_id: uuid.nullable(),
});
export const beekeeperInput = beekeeperFields.extend({ expected_revision: z.number().int().min(0) });
export const beekeeperProfile = beekeeperFields.extend({
  id: uuid, producer_id: uuid, revision: z.number().int().positive(),
  created_at: timestamp, updated_at: timestamp,
});
export const beekeeperParams = z.strictObject({ producer_id: uuid, profile_id: uuid });
export const portraitParams = z.strictObject({ profile_id: uuid, portrait_id: uuid });
export const uploadedPortrait = z.object({ id: uuid, uploaded: z.literal(true) });
export const beekeeperSelection = z.discriminatedUnion("state", [
  z.object({ state: z.literal("none") }),
  z.object({ state: z.enum(["draft", "published", "withdrawn"]),
    selection_id: uuid, profile_id: uuid, profile_revision: z.number().int().positive(), card: publicBeekeeper }),
]);
export const selectBeekeeperInput = z.union([
  z.strictObject({ profile_id: z.null() }),
  z.strictObject({ profile_id: uuid, expected_revision: z.number().int().positive(),
    selection_id: uuid, consent_confirmed: z.literal(true) }),
]);
export const scanStatus = z.enum(["registered", "previously_scanned", "unknown"]);
export const theme = z.enum(["origin", "lab_report", "tasting"]);
export const experimentStatus = z.enum(["draft", "active", "closed"]);
const slot = z.enum(["A", "B", "C"]);
const nonNegativeCount = z.number().int().nonnegative();

export const codeInput = z.strictObject({ code: z.string().max(128) });
export const scanInput = codeInput.extend({ scan_id: uuid });
/** How often a code has been verified and on which day (Qatar time) it was first verified. */
export const scanSummary = z.object({
  count: nonNegativeCount,
  first_on: z.iso.date().nullable(),
});
export const scanResult = z.object({ status: scanStatus, scans: scanSummary.optional() });

/** Fixed descriptions a verified buyer can pick. There is no free text to moderate. */
export const reviewTag = z.enum(["rich_taste", "thick", "natural", "aroma", "worth_price"]);
export const reviewInput = z.strictObject({
  code: z.string().max(128),
  scan_id: uuid,
  rating: z.number().int().min(1).max(5),
  tags: z.array(reviewTag).max(3).refine((tags) => new Set(tags).size === tags.length, "Tags must be distinct."),
});
/** Verified reviews across the producer's published batches. average is null until someone rates. */
export const reviewSummary = z.object({
  count: nonNegativeCount,
  average: z.number().min(1).max(5).nullable(),
  tags: z.array(z.object({ tag: reviewTag, count: nonNegativeCount })),
});
export const reviewResult = z.object({ recorded: z.literal(true), reviews: reviewSummary });

export const askInput = z.strictObject({
  code: z.string().max(128),
  question: z.string().trim().min(2).max(300),
});
export const askResult = z.object({ answer: z.string().max(1500) });

export const publicProducer = z.object({ name_ar: z.string(), name_en: z.string() });
export const publicBatch = z.object({
  number: z.string(),
  product_name_ar: z.string(),
  origin_ar: z.string(),
  harvested_on: z.iso.date().nullable(),
  packed_on: z.iso.date().nullable(),
  notes_ar: z.string().nullable(),
});
export const passport = z.discriminatedUnion("status", [
  z.object({ status: z.literal("unknown") }),
  z.object({
    status: z.enum(["registered", "previously_scanned"]),
    producer: publicProducer,
    batch: publicBatch,
    scans: scanSummary,
    reviews: reviewSummary,
    beekeeper: publicBeekeeper.optional(),
    attachments: z.array(z.object({
      kind: attachmentKind,
      content_type: evidenceMime,
      url: z.url(),
      expires_in: z.literal(evidenceTtlSeconds),
      source: z.literal("producer"),
    })),
  }),
]);

export const assignmentInput = z.strictObject({ producer_slug: slug });
export const variant = z.object({
  exposure_id: uuid,
  experiment_id: uuid,
  version: z.number().int().positive(),
  slot,
  theme,
  headline_ar: z.string(),
  body_ar: z.string(),
});
export const assignment = z.object({ variant: variant.nullable() });
export const exposureInput = z.strictObject({ exposure_id: uuid });
export const exposureResult = z.object({ recorded: z.literal(true) });
export const trustPhase = z.enum(["before", "after"]);
export const trustScore = z.number().int().min(1).max(7);
export const trustInput = z.strictObject({ exposure_id: uuid, phase: trustPhase, score: trustScore });
export const trustResult = z.object({ recorded: z.literal(true) });
const sampleFields = {
  exposure_id: uuid,
  request_id: uuid,
  full_name: z.string().trim().min(1).max(120),
};
export const sampleInput = z.discriminatedUnion("contact_channel", [
  z.strictObject({
    ...sampleFields,
    contact_channel: z.literal("email"),
    contact_value: z.string().trim().pipe(z.email().max(254)),
  }),
  z.strictObject({
    ...sampleFields,
    contact_channel: z.literal("phone"),
    contact_value: z.string().trim().regex(/^\+[1-9][0-9]{7,14}$/),
  }),
]);
export const sampleResult = z.object({ sample_id: uuid });

export const producerParams = z.strictObject({ producer_id: uuid });
export const batchParams = z.strictObject({ batch_id: uuid });
export const attachmentParams = batchParams.extend({ attachment_id: uuid });
export const attachmentQuery = z.strictObject({ kind: attachmentKind });
export const issuanceParams = z.strictObject({ issuance_id: uuid });
export const experimentParams = z.strictObject({ experiment_id: uuid });
export const scansQuery = z.strictObject({ since: timestamp });

export const staffProducer = publicProducer.extend({ id: uuid, slug, created_at: timestamp });
export const batchInput = z.strictObject({
  batch_number: z.string().trim().min(1).max(64),
  product_name_ar: z.string().trim().min(1).max(120),
  origin_ar: z.string().trim().min(1).max(200),
  harvested_on: z.iso.date().nullable().optional(),
  packed_on: z.iso.date().nullable().optional(),
  public_notes_ar: z.string().max(1000).nullable().optional(),
}).refine((item) => !item.harvested_on || !item.packed_on || item.packed_on >= item.harvested_on, {
  path: ["packed_on"],
  message: "Packing cannot precede harvest.",
});
export const batch = z.object({
  id: uuid,
  producer_id: uuid,
  batch_number: z.string(),
  product_name_ar: z.string(),
  origin_ar: z.string(),
  harvested_on: z.iso.date().nullable(),
  packed_on: z.iso.date().nullable(),
  public_notes_ar: z.string().nullable(),
  status: z.enum(["draft", "published", "archived"]),
  created_at: timestamp,
  updated_at: timestamp,
  published_at: timestamp.nullable(),
  archived_at: timestamp.nullable(),
});
export const batchPageQuery = z.strictObject({
  limit: z.string().regex(/^(?:[1-9]|[1-9][0-9]|100)$/).optional(),
  before_updated_at: timestamp.optional(),
  before_id: uuid.optional(),
}).refine((query) => Boolean(query.before_updated_at) === Boolean(query.before_id), {
  path: ["before_id"],
  message: "Pass both cursor fields together.",
});
export const attachment = z.object({
  id: uuid,
  batch_id: uuid,
  kind: attachmentKind,
  content_type: evidenceMime,
  published_at: timestamp.nullable(),
});
export const uploadedAttachment = attachment.extend({ uploaded: z.literal(true) });
export const publishInput = z.strictObject({ attachment_ids: z.array(uuid).max(12), beekeeper_selection_id: uuid.nullable().optional() });
export const issuanceInput = z.strictObject({
  request_id: uuid,
  quantity: z.number().int().min(1).max(500),
});
export const codes = z.object({
  issuance_id: uuid,
  packages: z.array(z.object({
    package_number: z.number().int().min(1).max(500),
    code: packageCode,
    passport_url: z.url(),
  })),
});
export const experiments = z.array(z.object({
  id: uuid,
  version: z.number().int().positive(),
  status: experimentStatus,
  started_at: timestamp.nullable(),
  closed_at: timestamp.nullable(),
}));
export const experimentMetrics = z.array(z.object({
  slot,
  theme,
  unique_exposed: nonNegativeCount,
  unique_requesting: nonNegativeCount,
  conversion_rate: z.number().min(0).max(1).nullable(),
}));
export const trustMetrics = z.array(z.object({
  slot,
  theme,
  unique_exposed: nonNegativeCount,
  unique_requesting: nonNegativeCount,
  n_trust: nonNegativeCount,
  mean_before: z.number().min(1).max(7).nullable(),
  mean_after: z.number().min(1).max(7).nullable(),
  lift_sum: z.number().int(),
  lift_sum_squares: nonNegativeCount,
}));
export const scanMetrics = z.object({
  first_scans: nonNegativeCount,
  repeat_scans: nonNegativeCount,
});
export const errorEnvelope = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    issues: z.array(z.object({ path: z.string(), code: z.string() })).optional(),
  }),
  request_id: uuid,
});

export type BatchInput = z.infer<typeof batchInput>;
export type EvidenceKind = z.infer<typeof attachmentKind>;
export type EvidenceMime = z.infer<typeof evidenceMime>;
