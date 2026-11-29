import { useEffect, useState } from 'react';

type Result<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'error'; error: unknown };

export function useResource<T>(load: (signal: AbortSignal) => Promise<T>, enabled = true) {
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<{
    load: typeof load;
    attempt: number;
    result: Result<T>;
  }>();

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    load(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setSettled({ load, attempt, result: { status: 'ready', data } });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setSettled({ load, attempt, result: { status: 'error', error } });
      },
    );
    return () => controller.abort();
  }, [attempt, enabled, load]);

  const result = enabled && settled?.load === load && settled.attempt === attempt
    ? settled.result : { status: 'loading' as const };
  return { result, retry: () => setAttempt((previous) => previous + 1) };
}
