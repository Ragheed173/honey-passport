import { batchInput, evidenceMaxBytes, evidenceMime, type EvidenceKind } from '@contract';
import { ApiError, errorCopy, producerApi, type Batch, type BatchPayload, type BatchCursor } from '../../lib/api';

export type Fields = { batch_number: string; product_name_ar: string; origin_ar: string;
  harvested_on: string; packed_on: string; public_notes_ar: string };
export const blank: Fields = {
  batch_number: '', product_name_ar: 'عسل السدر الفلسطيني', origin_ar: '',
  harvested_on: '', packed_on: '', public_notes_ar: '',
};
export function fieldsOf(b: Batch): Fields {
  return { batch_number: b.batch_number, product_name_ar: b.product_name_ar, origin_ar: b.origin_ar,
    harvested_on: b.harvested_on ?? '', packed_on: b.packed_on ?? '', public_notes_ar: b.public_notes_ar ?? '' };
}
export function payloadOf(fields: Fields) {
  return batchInput.safeParse({ ...fields, harvested_on: fields.harvested_on || null,
    packed_on: fields.packed_on || null, public_notes_ar: fields.public_notes_ar.trim() || null });
}
export function sameBatch(b: Batch, p: BatchPayload) {
  return b.batch_number === p.batch_number && b.product_name_ar === p.product_name_ar &&
    b.origin_ar === p.origin_ar && b.harvested_on === (p.harvested_on ?? null) &&
    b.packed_on === (p.packed_on ?? null) && b.public_notes_ar === (p.public_notes_ar ?? null);
}
export async function findBatch(producer: string, token: string, number: string) {
  let cursor: BatchCursor | undefined;
  do {
    const page = await producerApi.batches(producer, token, cursor);
    const known = page.items.find(b => b.batch_number === number);
    if (known) return known;
    cursor = page.next_cursor ?? undefined;
  } while (cursor);
}
export function storageKey(user: string, area: string, id: string) {
  return 'honey-producer/v1/' + user + '/' + area + '/' + id;
}
export function readLocal<T>(key: string): T | undefined {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? undefined; } catch { return undefined; }
}
export function saveLocal(key: string, value: unknown) {
  if (value === undefined) localStorage.removeItem(key);
  else localStorage.setItem(key, JSON.stringify(value));
}
export function failure(error: unknown) {
  if (error instanceof WorkflowError) return error.message;
  if (error instanceof ApiError) {
    if (error.status === 400) return 'راجع البيانات والمرفقات المختارة قبل المحاولة مرة أخرى.';
    if (error.status === 409) return 'تعارضت العملية مع حالة الدفعة الحالية. حدّث القائمة وراجع الدفعة.';
    if (error.status === 413) return 'حجم الملف أكبر من ١٠ ميغابايت.';
    if (error.status === 415) return 'صيغة الملف غير مدعومة أو تختلف عن محتواه.';
  }
  if (error instanceof DOMException && /QuotaExceeded|SecurityError/.test(error.name)) {
    return 'تعذّر تخزين العملية في هذا المتصفح. اسمح له بحفظ البيانات وحاول مجدداً.';
  }
  return errorCopy(error, 'تعذّر إكمال العملية. تأكّد من الاتصال وحاول مجدداً.');
}
export class WorkflowError extends Error {}

export async function fileIdentity(file: File, kind: EvidenceKind) {
  if (!file.size || file.size > evidenceMaxBytes) throw new WorkflowError('اختر ملفاً غير فارغ بحجم لا يتجاوز ١٠ ميغابايت.');
  const formats: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', pdf: 'application/pdf' };
  const parsed = evidenceMime.safeParse(file.type && file.type !== 'application/octet-stream'
    ? file.type : formats[file.name.split('.').pop()?.toLowerCase() ?? '']);
  if (!parsed.success || (parsed.data === 'application/pdf') !== (kind === 'lab_report')) {
    throw new WorkflowError(kind === 'lab_report' ? 'اختر تقريراً بصيغة PDF.' : 'اختر صورة JPEG أو PNG أو WebP.');
  }
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())),
    byte => byte.toString(16).padStart(2, '0')).join('');
  return { mime: parsed.data, identity: kind + '-' + hash };
}
