import {
  type EvidenceKind,
  type EvidenceMime,
  evidenceTtlSeconds,
  packageCode,
  type publicBatch,
  type publicProducer,
  type sampleInput,
  type scanStatus,
  type variant,
} from "../_shared/contracts.ts";
import type { z } from "zod";
import { ApiError } from "./errors.ts";
import type { Supabase } from "./supabase.ts";
import type { createVisitors } from "./visitors.ts";
import { beekeeperUseCases } from "./beekeeper-use-cases.ts";

type Status = z.infer<typeof scanStatus>;
type Projection = { status: "unknown" } | {
  status: Exclude<Status, "unknown">;
  producer: z.infer<typeof publicProducer>;
  batch: z.infer<typeof publicBatch>;
  attachments: Array<{ kind: EvidenceKind; content_type: EvidenceMime; object_path: string }>;
};

export function publicUseCases(db: Supabase, visitors: ReturnType<typeof createVisitors>) {
  async function limit(
    action: string,
    global: number,
    ...specific: Array<{ tag: string; value: string; max: number; seconds?: number }>
  ) {
    const quotas = [{ tag: "global", value: "global", max: global, seconds: 60 }, ...specific];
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
    async lookup(raw: string) {
      const code = normalizedCode(raw);
      await limit(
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
    async scan(request: Request, raw: string, scanId: string) {
      const visitor = await visitors.getOrCreate(request);
      const code = normalizedCode(raw);
      await limit(
        "scan",
        1200,
        { tag: "visitor", value: visitor.id, max: 30 },
        ...(code.success ? [{ tag: "code", value: code.data, max: 60 }] : []),
      );
      const status = code.success
        ? await db.publicRpc<Status>("honey_record_scan", { p_code: code.data, p_scan_id: scanId })
        : "unknown";
      return { status, cookie: visitor.cookie };
    },
    async assign(request: Request, slug: string) {
      const visitor = await visitors.getOrCreate(request);
      await limit("assignment", 1200, { tag: "visitor", value: visitor.id, max: 30 });
      const rows = await db.publicRpc<z.infer<typeof variant>[]>("honey_assign_variant", {
        p_producer_slug: slug,
        p_visitor_id: visitor.id,
      });
      return { variant: rows[0] ?? null, cookie: visitor.cookie };
    },
    async expose(request: Request, exposureId: string) {
      const visitor = await visitors.require(request);
      await limit("exposure", 1200, { tag: "visitor", value: visitor, max: 30 });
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
    async sample(request: Request, input: z.infer<typeof sampleInput>) {
      const visitor = await visitors.require(request);
      const contact = input.contact_channel === "email"
        ? input.contact_value.toLowerCase()
        : input.contact_value;
      await limit("sample", 300, { tag: "visitor", value: visitor, max: 10 }, {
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
