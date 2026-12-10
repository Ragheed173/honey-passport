import type { Passport } from '../../lib/api';
import { dateText, numberText } from '../../lib/format';

export type ScanSummary = Extract<Passport, { scans: unknown }>['scans'];

/** One sealed jar is rarely verified this often; a copied label usually is. */
export const suspiciousScans = 5;

export type ScanVerdict = {
  tone: 'registered' | 'previously_scanned' | 'unknown';
  icon: 'check' | 'caution';
  title: string;
  description: string;
};

export function timesText(count: number): string {
  if (count === 1) return 'مرة واحدة';
  if (count === 2) return 'مرتين';
  if (count <= 10) return `${numberText(count)} مرات`;
  return `${numberText(count)} مرة`;
}

/**
 * What the consumer should conclude from how often this code was verified.
 * `mine` is true once this visitor's own scan has been recorded and is part of the count.
 */
export function scanVerdict(scans: ScanSummary, mine: boolean): ScanVerdict {
  const since = scans.first_on ? ` منذ ${dateText(scans.first_on)}` : '';
  if (scans.count === 0) {
    return {
      tone: 'registered', icon: 'check', title: 'لم يتحقق أحد من هذا الرمز بعد',
      description: 'الرمز مسجّل ومرتبط بالدفعة أدناه. سجّل مسحك لتكون أول من يتحقق منه، وإذا رأيت لاحقاً أن الرمز مُسح قبل شرائك فاعتبرها علامة تحذير.',
    };
  }
  if (mine && scans.count === 1) {
    return {
      tone: 'registered', icon: 'check', title: 'أنت أول من تحقق من هذه العبوة',
      description: 'سُجّل مسحك كأول تحقق من هذا الرمز. إذا مسحه أحد غيرك لاحقاً فسيظهر العدد هنا لكل من يفتح الجواز.',
    };
  }
  if (scans.count >= suspiciousScans) {
    return {
      tone: 'unknown', icon: 'caution', title: `تنبيه: مُسح هذا الرمز ${timesText(scans.count)}${since}`,
      description: 'العبوة الواحدة نادراً ما تُمسح بهذا العدد، فقد يكون الملصق منسوخاً على عبوات أخرى. قارن رقم الدفعة بالمطبوع على العبوة، واشترِ من بائع معتمد.',
    };
  }
  return {
    tone: 'previously_scanned', icon: 'caution',
    title: `تحقق الناس من هذا الرمز ${timesText(scans.count)}${since}${mine ? '، بما فيها مسحك' : ''}`,
    description: 'هذا طبيعي إذا مسحت العبوة أنت أو أحد من عائلتك. إذا كانت العبوة جديدة ومغلقة ولم يمسحها أحد عندك، راجع رقم الدفعة وتواصل مع البائع.',
  };
}
