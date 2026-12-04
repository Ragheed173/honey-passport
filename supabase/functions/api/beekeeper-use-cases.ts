import { type z } from "zod";
import { type beekeeperInput, type publicBeekeeper, type selectBeekeeperInput, portraitTtlSeconds } from "../_shared/contracts.ts";
import type { EvidenceMime } from "../_shared/contracts.ts";
import type { Session, Supabase } from "./supabase.ts";

export type CardProjection = Omit<z.infer<typeof publicBeekeeper>, "portrait"> & { portrait_path: string | null };
type SelectionProjection = { state: "none" } | {
  state: "draft" | "published" | "withdrawn"; selection_id: string;
  profile_id: string; profile_revision: number; card: CardProjection;
};

export function beekeeperUseCases(db: Supabase) {
  async function sign(path: string) {
    const url = (await db.signEvidence([path], "honey-portraits", portraitTtlSeconds)).get(path);
    return url ? { url, expires_in: portraitTtlSeconds } : null;
  }
  async function card(value: CardProjection, includePortrait = true) {
    // Explicit projection: consent/identity/storage fields never cross the public boundary.
    const portrait = value.portrait_path && includePortrait ? await sign(value.portrait_path) : null;
    return { display_name: value.display_name, story_ar: value.story_ar, locality_ar: value.locality_ar,
      is_demo: value.is_demo, source: "producer" as const, ...(portrait ? { portrait } : {}) };
  }
  async function selection(value: SelectionProjection) {
    return value.state === "none" ? value : { ...value, card: await card(value.card, value.state !== "withdrawn") };
  }
  return {
    async publicCard(code: string) {
      const projected = await db.publicRpc<CardProjection | null>("honey_get_beekeeper", { p_code: code });
      if (!projected) return undefined;
      const result = await card(projected);
      // Recheck eligibility after signing, so withdrawal while Storage is responding hides the card.
      const current = await db.publicRpc<CardProjection | null>("honey_get_beekeeper", { p_code: code });
      return current ? result : undefined;
    },
    list(staff: Session, producerId: string) {
      return staff.rpc("honey_staff_beekeepers", { p_producer_id: producerId });
    },
    save(staff: Session, producerId: string, profileId: string, input: z.infer<typeof beekeeperInput>) {
      return staff.rpc("honey_save_beekeeper", { p_producer_id: producerId, p_profile_id: profileId,
        p_expected_revision: input.expected_revision, p_display_name: input.display_name,
        p_story_ar: input.story_ar, p_locality_ar: input.locality_ar, p_is_demo: input.is_demo,
        p_portrait_id: input.portrait_id });
    },
    async upload(staff: Session, profileId: string, portraitId: string, mime: EvidenceMime, bytes: Uint8Array<ArrayBuffer>) {
      const reserved = await staff.rpc<{ object_path: string }>("honey_prepare_portrait", {
        p_profile_id: profileId, p_portrait_id: portraitId, p_content_type: mime,
      });
      await staff.upload(reserved.object_path, mime, bytes, "honey-portraits");
      return { id: portraitId, uploaded: true };
    },
    async previewPortrait(staff: Session, profileId: string, portraitId: string) {
      const path = await staff.rpc<string | null>("honey_staff_portrait", {
        p_profile_id: profileId, p_portrait_id: portraitId,
      });
      return path ? sign(path) : null;
    },
    async get(staff: Session, batchId: string) {
      return selection(await staff.rpc<SelectionProjection>("honey_staff_batch_beekeeper", { p_batch_id: batchId }));
    },
    async select(staff: Session, batchId: string, input: z.infer<typeof selectBeekeeperInput>) {
      return selection(await staff.rpc<SelectionProjection>("honey_select_beekeeper", {
        p_batch_id: batchId, p_profile_id: input.profile_id,
        p_expected_revision: input.profile_id ? input.expected_revision : null,
        p_selection_id: input.profile_id ? input.selection_id : null,
        p_consent_confirmed: input.profile_id ? input.consent_confirmed : false,
      }));
    },
    async withdraw(staff: Session, batchId: string) {
      return selection(await staff.rpc<SelectionProjection>("honey_withdraw_beekeeper", { p_batch_id: batchId }));
    },
  };
}
