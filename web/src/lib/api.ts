import type { ZodType } from 'zod';
import {
  assignment, errorEnvelope, experiments, experimentMetrics, exposureResult, passport,
  sampleResult, scanMetrics, scanResult, staffProducer,
} from '@contract';
import type { input, output } from 'zod';
import type { sampleInput } from '@contract';

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, readonly retryAfter?: number) {
    super(code);
  }
}

async function request<T>(path: string, schema: ZodType<T>, {
  body, signal, token,
}: { body?: unknown; signal?: AbortSignal; token?: string } = {}): Promise<T> {
  const response = await fetch('/api/v1' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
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
  sample: (body: Sample, signal?: AbortSignal) => request('/landing/samples', sampleResult, { body, signal }),
  lookup: (code: string, signal?: AbortSignal) => request('/passports/lookup', passport, { body: { code }, signal }),
  recordScan: (code: string, id: string) => request('/passports/scans', scanResult, {
    body: { code, scan_id: id },
  }),
};

export const staffApi = {
  producers: (token: string, signal?: AbortSignal) =>
    request('/staff/producers', staffProducer.array(), { token, signal }),
  experiments: (producer: string, token: string, signal?: AbortSignal) =>
    request(`/staff/producers/${encodeURIComponent(producer)}/experiments`, experiments, { token, signal }),
  experimentMetrics: (id: string, token: string, signal?: AbortSignal) =>
    request(`/staff/experiments/${encodeURIComponent(id)}/metrics`, experimentMetrics, { token, signal }),
  scans: (producer: string, since: string, token: string, signal?: AbortSignal) =>
    request(`/staff/producers/${encodeURIComponent(producer)}/metrics/scans?${new URLSearchParams({ since })}`,
      scanMetrics, { token, signal }),
};

export function errorCopy(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.status === 429) return error.retryAfter
      ? `كثرت المحاولات. أعد المحاولة بعد ${new Intl.NumberFormat('ar-QA').format(error.retryAfter)} ثانية.`
      : 'كثرت المحاولات. أعد المحاولة بعد قليل.';
    if (error.status === 401) return 'انتهت جلسة الفريق. سجّل الدخول مرة أخرى.';
    if (error.status === 403) return 'لا تتوفر لهذا الحساب صلاحية الوصول.';
  }
  return fallback;
}
