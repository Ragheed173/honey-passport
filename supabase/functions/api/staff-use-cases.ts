import {
  type attachment,
  type batch,
  type BatchInput,
  type EvidenceKind,
  type EvidenceMime,
  type staffProducer,
} from "../_shared/contracts.ts";
import type { z } from "zod";
import type { Session } from "./supabase.ts";
import { forbidden, unavailable } from "./errors.ts";

function batchPayload(input: BatchInput) {
  return {
    p_batch_number: input.batch_number,
    p_product_name_ar: input.product_name_ar,
    p_origin_ar: input.origin_ar,
    p_harvested_on: input.harvested_on ?? null,
    p_packed_on: input.packed_on ?? null,
    p_public_notes_ar: input.public_notes_ar ?? null,
  };
}

type Batch = z.infer<typeof batch>;
type CodeRow = { issuance_id: string; package_number: number; code: string };
type StoredAttachment = z.infer<typeof attachment> & { object_path: string };

export function staffUseCases(webOrigin: string) {
  function formatCodes(rows: CodeRow[]) {
    if (!rows[0]) throw unavailable();
    return {
      issuance_id: rows[0].issuance_id,
      packages: rows.map(({ package_number, code }) => ({
        package_number,
        code,
        passport_url: `${webOrigin}/p/${code}`,
      })),
    };
  }

  async function producers(staff: Session) {
    return await staff.rpc<z.infer<typeof staffProducer>[]>("honey_staff_producers");
  }

  return {
    producers,
    async batches(staff: Session, producerId: string, query: {
      limit?: string;
      before_updated_at?: string;
      before_id?: string;
    }) {
      if (!(await producers(staff)).some((item) => item.id === producerId)) throw forbidden();
      const limit = Number(query.limit ?? "50");
      const items = await staff.rpc<Batch[]>("honey_staff_batches", {
        p_producer_id: producerId,
        p_limit: limit,
        p_before_updated_at: query.before_updated_at ?? null,
        p_before_id: query.before_id ?? null,
      });
      const last = items.at(-1);
      return {
        items,
        next_cursor: last && items.length === limit
          ? { before_updated_at: last.updated_at, before_id: last.id }
          : null,
      };
    },
    create(staff: Session, producerId: string, input: BatchInput) {
      return staff.rpc("honey_create_batch", { p_producer_id: producerId, ...batchPayload(input) });
    },
    update(staff: Session, batchId: string, input: BatchInput) {
      return staff.rpc("honey_update_draft", { p_batch_id: batchId, ...batchPayload(input) });
    },
    attachments(staff: Session, batchId: string) {
      return staff.rpc("honey_staff_attachments", { p_batch_id: batchId });
    },
    async upload(
      staff: Session,
      batchId: string,
      id: string,
      kind: EvidenceKind,
      type: EvidenceMime,
      bytes: Uint8Array<ArrayBuffer>,
    ) {
      const attachment = await staff.rpc<StoredAttachment>("honey_prepare_attachment", {
        p_batch_id: batchId,
        p_attachment_id: id,
        p_kind: kind,
        p_content_type: type,
      });
      await staff.upload(attachment.object_path, type, bytes);
      return { ...attachment, uploaded: true };
    },
    publish(staff: Session, batchId: string, attachments: string[], selectionId?: string | null) {
      return staff.rpc(selectionId === undefined ? "honey_publish_batch" : "honey_publish_batch_reviewed", {
        p_batch_id: batchId,
        p_attachment_ids: attachments,
        ...(selectionId !== undefined ? { p_selection_id: selectionId } : {}),
      });
    },
    archive(staff: Session, batchId: string) {
      return staff.rpc("honey_archive_batch", { p_batch_id: batchId });
    },
    async issue(staff: Session, batchId: string, requestId: string, quantity: number) {
      const rows = await staff.rpc<CodeRow[]>("honey_issue_codes", {
        p_batch_id: batchId,
        p_request_id: requestId,
        p_quantity: quantity,
      });
      return formatCodes(rows);
    },
    async export(staff: Session, id: string) {
      return formatCodes(await staff.rpc<CodeRow[]>("honey_export_codes", { p_issuance_id: id }));
    },
    experiments(staff: Session, producerId: string) {
      return staff.rpc("honey_staff_experiments", { p_producer_id: producerId });
    },
    experimentMetrics(staff: Session, experimentId: string) {
      return staff.rpc("honey_experiment_metrics", { p_experiment_id: experimentId });
    },
    trustMetrics(staff: Session, experimentId: string) {
      return staff.rpc("honey_trust_metrics", { p_experiment_id: experimentId });
    },
    async scanMetrics(staff: Session, producerId: string, since: string) {
      const rows = await staff.rpc<unknown[]>("honey_scan_metrics", {
        p_producer_id: producerId,
        p_since: since,
      });
      return rows[0];
    },
  };
}
