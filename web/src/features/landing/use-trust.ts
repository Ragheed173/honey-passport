import { useState } from 'react';
import { ApiError, api } from '../../lib/api';

/** before: the first answer is still needed. after: the message is shown, the second answer is next. */
export type TrustStage = 'before' | 'after' | 'done';
type Phase = 'before' | 'after';

const storageKey = (exposureId: string) => `honey.trust.v1:${exposureId}`;

function remembered(exposureId: string): TrustStage {
  try {
    const stored = sessionStorage.getItem(storageKey(exposureId));
    if (stored === 'after' || stored === 'done') return stored;
  } catch { /* Without storage a reload simply asks again, and the server keeps the first answer. */ }
  return 'before';
}

/**
 * Sequences the two trust answers for one assigned message. With no assigned message there is
 * nothing to measure, so the visitor is never gated.
 */
export function useTrust(exposureId: string | undefined) {
  const [progress, setProgress] = useState<{ id: string; stage: TrustStage }>();
  const stage: TrustStage = !exposureId ? 'done'
    : progress?.id === exposureId ? progress.stage : remembered(exposureId);

  async function save(phase: Phase, score: number) {
    if (!exposureId) return;
    try {
      await api.trust({ exposure_id: exposureId, phase, score });
    } catch (error) {
      // The server keeps the first answer for a phase. A conflict means this phase is already stored.
      if (!(error instanceof ApiError && error.status === 409)) throw error;
    }
    const next: TrustStage = phase === 'before' ? 'after' : 'done';
    try { sessionStorage.setItem(storageKey(exposureId), next); } catch { /* Storage may be unavailable. */ }
    setProgress({ id: exposureId, stage: next });
  }

  return { stage, save };
}
