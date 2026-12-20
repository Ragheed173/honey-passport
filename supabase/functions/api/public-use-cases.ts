import {
  type EvidenceKind,
  type EvidenceMime,
  evidenceTtlSeconds,
  packageCode,
  type publicBatch,
  type publicProducer,
  type sampleInput,
  type trustInput,
  type scanStatus,
  type scanSummary,
  type reviewInput,
  type reviewSummary,
  type variant,
} from "../_shared/contracts.ts";
import type { z } from "zod";
import { ApiError } from "./errors.ts";
import type { Supabase } from "./supabase.ts";
import type { createClients } from "./clients.ts";
import type { createVisitors } from "./visitors.ts";
import { beekeeperUseCases } from "./beekeeper-use-cases.ts";
import type { createAssistant } from "./assistant.ts";

type Status = z.infer<typeof scanStatus>;
type Projection = { status: "unknown" } | {
  status: Exclude<Status, "unknown">;
  producer: z.infer<typeof publicProducer>;
  batch: z.infer<typeof publicBatch>;
  scans: z.infer<typeof scanSummary>;
  reviews: z.infer<typeof reviewSummary>;
  attachments: Array<{ kind: EvidenceKind; content_type: EvidenceMime; object_path: string }>;
};

// Per-minute budgets for one network client. Mobile carriers put many people behind one
// address, so these are generous for people and still far below the global budgets.
const clientBudget = { lookup: 120, scan: 60, assignment: 60, exposure: 60, trust: 60, sample: 20, review: 20, ask: 10 };

export function publicUseCases(
  db: Supabase,
  visitors: ReturnType<typeof createVisitors>,
  clients: ReturnType<typeof createClients>,
  assistant: ReturnType<typeof createAssistant>,
) {
  async function limit(
    request: Request,
    action: keyof typeof clientBudget,
    global: number,
    ...specific: Array<{ tag: string; value: string; max: number; seconds?: number }>
  ) {
    const client = await clients.key(request);
    // Narrow budgets come first and the shared global budget last. The database rolls back
    // every counter of a rejected request, so abusive traffic cannot drain the global budget.
    const quotas = [
      ...specific,
      ...(client ? [{ tag: "client", value: client, max: clientBudget[action] }] : []),
      { tag: "global", value: "global", max: global, seconds: 60 },
    ];
    const checks = await Promise.all(quotas.map(async (item) => {
      const scope = action + "_" + item.tag;
      return {
        scope,
        key_hash: await visitors.digest(scope, item.value),
        max_hits: item.max,
        seconds: item.seconds ?? 60,
      };
    }));
    const wait = await db.checkLimits(checks);
    if (wait > 0) {
      throw new ApiError(429, "rate_limited", "Too many requests. Try again later.", undefined, {
        "Retry-After": String(wait),
      });
    }
  }
  const normalizedCode = (raw: string) => packageCode.safeParse(raw.trim().toLowerCase());

  return {
    async lookup(request: Request, raw: string) {
      const code = normalizedCode(raw);
      await limit(
        request,
        "lookup",
        1800,
        ...(code.success ? [{ tag: "code", value: code.data, max: 120 }] : []),
      );
      if (!code.success) return { status: "unknown" };
      const result = await db.publicRpc<Projection>("honey_get_passport", { p_code: code.data });
      if (result.status === "unknown") return result;
      const urls = await db.signEvidence(
        result.attachments.map((attachment) => attachment.object_path),
      );
      const attachments = result.attachments.flatMap(({ kind, content_type, object_path }) => {
        const signed = urls.get(object_path);
        if (!signed) return [];
        const url = new URL(signed);
        if (kind === "lab_report") url.searchParams.set("download", "lab-report.pdf");
        return [{
          kind,
          content_type,
          url: url.href,
          expires_in: evidenceTtlSeconds,
          source: "producer",
        }];
      });
      const beekeeper = await beekeeperUseCases(db).publicCard(code.data);
      return { ...result, attachments, ...(beekeeper ? { beekeeper } : {}) };
    },
    async ask(request: Request, raw: string, question: string) {
      const code = normalizedCode(raw);
      // Model calls cost money: a tight per-client budget, a per-jar budget and a low global one.
      await limit(
        request,
        "ask",
        300,
        ...(code.success ? [{ tag: "code", value: code.data, max: 30 }] : []),
      );
      if (!code.success) return { answer: "لا يوجد جواز منشور لهذا الرمز، فلا أستطيع الإجابة." };
      const result = await db.publicRpc<Projection>("honey_get_passport", { p_code: code.data });
      if (result.status === "unknown") {
        return { answer: "لا يوجد جواز منشور لهذا الرمز، فلا أستطيع الإجابة." };
      }
      return {
        answer: await assistant.answer(
          {
            producer: result.producer,
            batch: result.batch,
            scans: result.scans,
            reviews: { count: result.reviews.count, average: result.reviews.average },
          },
          question,
        ),
      };
    },
    async scan(request: Request, raw: string, scanId: string) {
      const visitor = await visitors.getOrCreate(request);
      const code = normalizedCode(raw);
      await limit(
        request,
        "scan",
        1200,
        { tag: "visitor", value: visitor.id, max: 30 },
        ...(code.success ? [{ tag: "code", value: code.data, max: 60 }] : []),
      );
      if (!code.success) return { status: "unknown" as Status, cookie: visitor.cookie };
      const status = await db.publicRpc<Status>("honey_record_scan", {
        p_code: code.data,
        p_scan_id: scanId,
      });
      if (status === "unknown") return { status, cookie: visitor.cookie };
      const scans = await db.publicRpc<z.infer<typeof scanSummary>>("honey_scan_summary", {
        p_code: code.data,
      });
      return { status, scans, cookie: visitor.cookie };
    },
    async assign(request: Request, slug: string) {
      const visitor = await visitors.getOrCreate(request);
      await limit(request, "assignment", 1200, { tag: "visitor", value: visitor.id, max: 30 });
      const rows = await db.publicRpc<z.infer<typeof variant>[]>("honey_assign_variant", {
        p_producer_slug: slug,
        p_visitor_id: visitor.id,
      });
      return { variant: rows[0] ?? null, cookie: visitor.cookie };
    },
    async expose(request: Request, exposureId: string) {
      const visitor = await visitors.require(request);
      await limit(request, "exposure", 1200, { tag: "visitor", value: visitor, max: 30 });
      const recorded = await db.publicRpc<boolean>("honey_record_exposure", {
        p_exposure_id: exposureId,
        p_visitor_id: visitor,
      });
      if (!recorded) {
        throw new ApiError(
          409,
          "exposure_unavailable",
          "Request the current landing variant and try again.",
        );
      }
      return { recorded };
    },
    async review(request: Request, input: z.infer<typeof reviewInput>) {
      const visitor = await visitors.require(request);
      const code = normalizedCode(input.code);
      await limit(request, "review", 600, { tag: "visitor", value: visitor, max: 10 });
      if (!code.success) {
        throw new ApiError(400, "invalid_operation", "The operation parameters are invalid.");
      }
      const reviews = await db.publicRpc<z.infer<typeof reviewSummary>>("honey_record_review", {
        p_code: code.data,
        p_scan_id: input.scan_id,
        p_visitor_id: visitor,
        p_rating: input.rating,
        p_tags: input.tags,
      });
      return { recorded: true as const, reviews };
    },
    async trust(request: Request, input: z.infer<typeof trustInput>) {
      const visitor = await visitors.require(request);
      await limit(request, "trust", 1200, { tag: "visitor", value: visitor, max: 30 });
      await db.publicRpc("honey_record_trust", {
        p_exposure_id: input.exposure_id,
        p_visitor_id: visitor,
        p_phase: input.phase,
        p_score: input.score,
      });
      return { recorded: true as const };
    },
    async sample(request: Request, input: z.infer<typeof sampleInput>) {
      const visitor = await visitors.require(request);
      const contact = input.contact_channel === "email"
        ? input.contact_value.toLowerCase()
        : input.contact_value;
      await limit(request, "sample", 300, { tag: "visitor", value: visitor, max: 10 }, {
        tag: "contact",
        value: `${input.contact_channel}:${contact}`,
        max: 20,
        seconds: 3600,
      });
      const id = await db.publicRpc<string>("honey_submit_sample", {
        p_exposure_id: input.exposure_id,
        p_visitor_id: visitor,
        p_request_id: input.request_id,
        p_full_name: input.full_name,
        p_contact_channel: input.contact_channel,
        p_contact_value: input.contact_value,
      });
      return { sample_id: id };
    },
  };
}
