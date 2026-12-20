import { z, type ZodType } from 'zod';
import {
  attachment, batch, batchInput, codes, issuanceInput, publishInput, uploadedAttachment,
  assignment, errorEnvelope, experiments, experimentMetrics, exposureResult, passport,
  askResult, reviewResult, sampleResult, scanMetrics, scanResult, staffProducer, trustMetrics, trustResult,
  beekeeperProfile, beekeeperInput, beekeeperSelection, selectBeekeeperInput, uploadedPortrait, signedPortrait, publicBeekeeper,
} from '@contract';
import type { EvidenceKind, EvidenceMime } from '@contract';
import type { input, output } from 'zod';
import type { reviewInput, sampleInput, trustInput } from '@contract';

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, readonly retryAfter?: number) {
    super(code);
  }
}

async function request<T>(path: string, schema: ZodType<T>, {
  body, signal, token, method, file, mime,
}: { body?: unknown; signal?: AbortSignal; token?: string; method?: string; file?: File; mime?: EvidenceMime } = {}): Promise<T> {
  const response = await fetch('/api/v1' + path, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: {
      Accept: 'application/json',
      ...(file && mime ? { 'Content-Type': mime } : body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: file ?? (body === undefined ? undefined : JSON.stringify(body)),
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
  });
  const json: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const parsed = errorEnvelope.safeParse(json);
    const retryAfter = Number(response.headers.get('Retry-After')) || undefined;
    throw new ApiError(response.status, parsed.success ? parsed.data.error.code : 'request_failed', retryAfter);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new ApiError(502, 'invalid_response');
  return parsed.data;
}

export type Variant = NonNullable<output<typeof assignment>['variant']>;
export type Passport = output<typeof passport>;
export type CodeStatus = output<typeof scanResult>['status'];
export type Experiment = output<typeof experiments>[number];
export type Metric = output<typeof experimentMetrics>[number];
export type Sample = input<typeof sampleInput>;
export type TrustAnswer = input<typeof trustInput>;
export type TrustMetric = output<typeof trustMetrics>[number];

export const producerSlug = import.meta.env.VITE_PRODUCER_SLUG || 'naba-al-safa';
export const localSeed = producerSlug === 'naba-al-safa-demo';

// Assignment can set the first-party cookie. Share concurrent initial reads so one
// page never renders an assignment from a competing cookie-less request.
let assigning: Promise<output<typeof assignment>> | undefined;

export const api = {
  assignment() {
    assigning ??= request('/landing/assignment', assignment, { body: { producer_slug: producerSlug } })
      .finally(() => { assigning = undefined; });
    return assigning;
  },
  exposure: (id: string) => request('/landing/exposures', exposureResult, { body: { exposure_id: id } }),
  trust: (body: TrustAnswer) => request('/landing/trust', trustResult, { body }),
  sample: (body: Sample, signal?: AbortSignal) => request('/landing/samples', sampleResult, { body, signal }),
  lookup: (code: string, signal?: AbortSignal) => request('/passports/lookup', passport, { body: { code }, signal }),
  recordScan: (code: string, id: string) => request('/passports/scans', scanResult, {
    body: { code, scan_id: id },
  }),
  ask: (code: string, question: string, signal?: AbortSignal) => request('/passports/ask', askResult, {
    body: { code, question }, signal: signal ?? AbortSignal.timeout(25_000),
  }),
  recordReview: (body: input<typeof reviewInput>) => request('/passports/reviews', reviewResult, { body }),
};

export const staffApi = {
  producers: (token: string, signal?: AbortSignal) =>
    request('/staff/producers', staffProducer.array(), { token, signal }),
  experiments: (producer: string, token: string, signal?: AbortSignal) =>
    request(`/staff/producers/${encodeURIComponent(producer)}/experiments`, experiments, { token, signal }),
  experimentMetrics: (id: string, token: string, signal?: AbortSignal) =>
    request(`/staff/experiments/${encodeURIComponent(id)}/metrics`, experimentMetrics, { token, signal }),
  trustMetrics: (id: string, token: string, signal?: AbortSignal) =>
    request(`/staff/experiments/${encodeURIComponent(id)}/trust`, trustMetrics, { token, signal }),
  scans: (producer: string, since: string, token: string, signal?: AbortSignal) =>
    request(`/staff/producers/${encodeURIComponent(producer)}/metrics/scans?${new URLSearchParams({ since })}`,
      scanMetrics, { token, signal }),
};

const batchPage = z.object({ items: batch.array(), next_cursor: z.object({
  before_updated_at: z.string(), before_id: z.uuid(),
}).nullable() });
export type Batch = output<typeof batch>;
export type BatchPayload = input<typeof batchInput>;
export type BatchCursor = NonNullable<output<typeof batchPage>['next_cursor']>;
export type BatchAttachment = output<typeof attachment>;
export type IssuedCodes = output<typeof codes>;
export type BeekeeperProfile = output<typeof beekeeperProfile>;
export type BeekeeperPayload = input<typeof beekeeperInput>;
export type BeekeeperSelection = output<typeof beekeeperSelection>;
export type SelectBeekeeper = input<typeof selectBeekeeperInput>;
export type PublicBeekeeper = output<typeof publicBeekeeper>;
const producerBatches = (id: string) => '/staff/producers/' + encodeURIComponent(id) + '/batches';
const batchPath = (id: string) => '/staff/batches/' + encodeURIComponent(id);

export const producerApi = {
  batches: (producer: string, token: string, cursor?: BatchCursor, signal?: AbortSignal) =>
    request(producerBatches(producer) + (cursor ? '?' + new URLSearchParams(cursor) : ''), batchPage, { token, signal }),
  create: (producer: string, token: string, body: BatchPayload) =>
    request(producerBatches(producer), batch, { token, body: batchInput.parse(body) }),
  update: (id: string, token: string, body: BatchPayload) =>
    request(batchPath(id), batch, { token, method: 'PUT', body: batchInput.parse(body) }),
  attachments: (id: string, token: string, signal?: AbortSignal) =>
    request(batchPath(id) + '/attachments', attachment.array(), { token, signal }),
  upload: (id: string, token: string, attachmentId: string, kind: EvidenceKind, file: File, mime: EvidenceMime) =>
    request(batchPath(id) + '/attachments/' + encodeURIComponent(attachmentId) + '?kind=' + kind, uploadedAttachment,
      { token, method: 'PUT', file, mime, signal: AbortSignal.timeout(60_000) }),
  publish: (id: string, token: string, ids: string[], selectionId?: string | null) =>
    request(batchPath(id) + '/publish', batch, { token, body: publishInput.parse({ attachment_ids: ids, beekeeper_selection_id: selectionId }) }),
  issue: (id: string, token: string, key: string, quantity: number) => request(batchPath(id) + '/issuances', codes,
    { token, body: issuanceInput.parse({ request_id: key, quantity }) }),
  export: (id: string, token: string) =>
    request('/staff/issuances/' + encodeURIComponent(id) + '/codes', codes, { token }),
};

const beekeepersPath = (producer: string) => '/staff/producers/' + encodeURIComponent(producer) + '/beekeepers';
const portraitPath = (profile: string, portrait: string) => '/staff/beekeepers/' + encodeURIComponent(profile) + '/portraits/' + encodeURIComponent(portrait);
export const beekeeperApi = {
  list: (producer: string, token: string, signal?: AbortSignal) => request(beekeepersPath(producer), beekeeperProfile.array(), { token, signal }),
  save: (producer: string, id: string, token: string, body: BeekeeperPayload) =>
    request(beekeepersPath(producer) + '/' + encodeURIComponent(id), beekeeperProfile, { token, method: 'PUT', body: beekeeperInput.parse(body) }),
  upload: (profile: string, id: string, token: string, file: File, mime: EvidenceMime) =>
    request(portraitPath(profile, id), uploadedPortrait, { token, method: 'PUT', file, mime, signal: AbortSignal.timeout(60_000) }),
  portrait: (profile: string, id: string, token: string, signal?: AbortSignal) =>
    request(portraitPath(profile, id), signedPortrait.nullable(), { token, signal }),
  selection: (batch: string, token: string, signal?: AbortSignal) => request(batchPath(batch) + '/beekeeper', beekeeperSelection, { token, signal }),
  select: (batch: string, token: string, body: SelectBeekeeper) => request(batchPath(batch) + '/beekeeper', beekeeperSelection,
    { token, method: 'PUT', body: selectBeekeeperInput.parse(body) }),
  withdraw: (batch: string, token: string) => request(batchPath(batch) + '/beekeeper/withdraw', beekeeperSelection, { token, method: 'POST' }),
};

export function errorCopy(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.status === 429) return error.retryAfter
      ? `كثرت المحاولات. أعد المحاولة بعد ${new Intl.NumberFormat('ar-QA').format(error.retryAfter)} ثانية.`
      : 'كثرت المحاولات. أعد المحاولة بعد قليل.';
    if (error.status === 401) return 'انتهت جلسة الفريق. سجّل الدخول مرة أخرى.';
    if (error.code === 'assistant_unavailable') return 'المساعد غير متاح الآن. جرّب بعد قليل.';
    if (error.status === 403) return 'لا تتوفر لهذا الحساب صلاحية الوصول.';
  }
  return fallback;
}
