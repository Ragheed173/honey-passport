import { z } from "zod";

export const uuid = z.uuid();
export const timestamp = z.iso.datetime({ offset: true });
export const slug = z.string().regex(/^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/);
export const packageCode = z.string().regex(/^[0-9a-f]{48}$/);
export const attachmentKind = z.enum(["photo", "lab_report"]);
export const evidenceMime = z.enum(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
export const evidenceMaxBytes = 10 * 1024 * 1024;
export const evidenceTtlSeconds = 300;
export const scanStatus = z.enum(["registered", "previously_scanned", "unknown"]);
export const theme = z.enum(["origin", "lab_report", "tasting"]);
export const experimentStatus = z.enum(["draft", "active", "closed"]);
const slot = z.enum(["A", "B", "C"]);
const nonNegativeCount = z.number().int().nonnegative();

export const codeInput = z.strictObject({ code: z.string().max(128) });
export const scanInput = codeInput.extend({ scan_id: uuid });
export const scanResult = z.object({ status: scanStatus });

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
export const publishInput = z.strictObject({ attachment_ids: z.array(uuid).max(12) });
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
