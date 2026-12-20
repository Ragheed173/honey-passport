import { evidenceMaxBytes, evidenceMime, portraitMaxBytes, portraitMime } from "../_shared/contracts.ts";
import { operations as o } from "../_shared/operations.ts";
import { matchesEvidence, readBytes } from "./bytes.ts";
import type { Config } from "./config.ts";
import { ApiError } from "./errors.ts";
import { bind, router } from "./http.ts";
import { publicUseCases } from "./public-use-cases.ts";
import { staffUseCases } from "./staff-use-cases.ts";
import { createSupabase } from "./supabase.ts";
import { createClients } from "./clients.ts";
import { createVisitors } from "./visitors.ts";
import { beekeeperUseCases } from "./beekeeper-use-cases.ts";
import { createAssistant } from "./assistant.ts";

export function createApp(config: Config, doFetch = fetch) {
  const db = createSupabase(config, doFetch);
  const pub = publicUseCases(db, createVisitors(config), createClients(config), createAssistant(config, doFetch));
  const owners = staffUseCases(config.publicWebOrigin);
  const beekeepers = beekeeperUseCases(db);
  const routes = [
    bind(o.beekeepers, async ({ staff, params }) => ({ data: await beekeepers.list(staff, params.producer_id) })),
    bind(o.saveBeekeeper, async ({ staff, params, body }) => ({
      data: await beekeepers.save(staff, params.producer_id, params.profile_id, body),
    })),
    bind(o.uploadPortrait, async ({ request, staff, params }) => {
      const mime = portraitMime.safeParse(request.headers.get("Content-Type")?.toLowerCase());
      if (!mime.success) throw new ApiError(415, "unsupported_evidence", "Choose a JPEG, PNG or WebP portrait.");
      const bytes = await readBytes(request, portraitMaxBytes);
      if (!matchesEvidence(bytes, mime.data, "photo")) {
        throw new ApiError(415, "unsupported_evidence", "The file signature does not match its content type.");
      }
      return { data: await beekeepers.upload(staff, params.profile_id, params.portrait_id, mime.data, bytes) };
    }),
    bind(o.previewPortrait, async ({ staff, params }) => ({
      data: await beekeepers.previewPortrait(staff, params.profile_id, params.portrait_id),
    })),
    bind(o.batchBeekeeper, async ({ staff, params }) => ({ data: await beekeepers.get(staff, params.batch_id) })),
    bind(o.selectBeekeeper, async ({ staff, params, body }) => ({ data: await beekeepers.select(staff, params.batch_id, body) })),
    bind(o.withdrawBeekeeper, async ({ staff, params }) => ({ data: await beekeepers.withdraw(staff, params.batch_id) })),
    bind(o.lookup, async ({ request, body }) => ({ data: await pub.lookup(request, body.code) })),
    bind(o.scan, async ({ request, body }) => {
      const { cookie, ...data } = await pub.scan(request, body.code, body.scan_id);
      return { cookie, data };
    }),
    bind(o.assign, async ({ request, body }) => {
      const { cookie, variant } = await pub.assign(request, body.producer_slug);
      return { cookie, data: { variant } };
    }),
    bind(
      o.expose,
      async ({ request, body }) => ({ data: await pub.expose(request, body.exposure_id) }),
    ),
    bind(o.trust, async ({ request, body }) => ({ data: await pub.trust(request, body) })),
    bind(o.ask, async ({ request, body }) => ({ data: await pub.ask(request, body.code, body.question) })),
    bind(o.review, async ({ request, body }) => ({ data: await pub.review(request, body) })),
    bind(o.sample, async ({ request, body }) => ({ data: await pub.sample(request, body) })),
    bind(o.producers, async ({ staff }) => ({ data: await owners.producers(staff) })),
    bind(o.batches, async ({ staff, params, query }) => ({
      data: await owners.batches(staff, params.producer_id, query),
    })),
    bind(o.create, async ({ staff, params, body }) => ({
      data: await owners.create(staff, params.producer_id, body),
    })),
    bind(o.update, async ({ staff, params, body }) => ({
      data: await owners.update(staff, params.batch_id, body),
    })),
    bind(o.attachments, async ({ staff, params }) => ({
      data: await owners.attachments(staff, params.batch_id),
    })),
    bind(o.upload, async ({ request, staff, params, query }) => {
      const mime = evidenceMime.safeParse(request.headers.get("Content-Type")?.toLowerCase());
      if (!mime.success || (query.kind === "lab_report") !== (mime.data === "application/pdf")) {
        throw new ApiError(
          415,
          "unsupported_evidence",
          "Use JPEG, PNG or WebP for photos and PDF for reports.",
        );
      }
      const bytes = await readBytes(request, evidenceMaxBytes);
      if (!matchesEvidence(bytes, mime.data, query.kind)) {
        throw new ApiError(
          415,
          "unsupported_evidence",
          "The file signature does not match its content type.",
        );
      }
      return {
        data: await owners.upload(
          staff,
          params.batch_id,
          params.attachment_id,
          query.kind,
          mime.data,
          bytes,
        ),
      };
    }),
    bind(o.publish, async ({ staff, params, body }) => ({
      data: await owners.publish(staff, params.batch_id, body.attachment_ids, body.beekeeper_selection_id),
    })),
    bind(
      o.archive,
      async ({ staff, params }) => ({ data: await owners.archive(staff, params.batch_id) }),
    ),
    bind(o.issue, async ({ staff, params, body }) => ({
      data: await owners.issue(staff, params.batch_id, body.request_id, body.quantity),
    })),
    bind(
      o.export,
      async ({ staff, params }) => ({ data: await owners.export(staff, params.issuance_id) }),
    ),
    bind(o.experiments, async ({ staff, params }) => ({
      data: await owners.experiments(staff, params.producer_id),
    })),
    bind(o.variants, async ({ staff, params }) => ({
      data: await owners.experimentMetrics(staff, params.experiment_id),
    })),
    bind(o.trustResults, async ({ staff, params }) => ({
      data: await owners.trustMetrics(staff, params.experiment_id),
    })),
    bind(o.scans, async ({ staff, params, query }) => ({
      data: await owners.scanMetrics(staff, params.producer_id, query.since),
    })),
  ];
  return router(
    routes,
    db,
    config.publicWebOrigin,
    (event) => console.error(JSON.stringify(event)),
  );
}
