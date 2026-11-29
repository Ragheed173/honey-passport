import { useEffect, useState } from 'react';
import type { RefObject } from 'react';
import { api } from '../../lib/api';

type State = 'waiting' | 'recording' | 'recorded' | 'error';

export function useExposure(id: string | undefined, heading: RefObject<HTMLHeadingElement | null>) {
  const [attempt, setAttempt] = useState(0);
  const [value, setValue] = useState<{ id: string; state: State; error?: unknown }>();

  useEffect(() => {
    const element = heading.current;
    if (!id || !element) return;
    let mounted = true;
    let started = false;
    let observer: IntersectionObserver | undefined;
    function maybeRecord() {
      if (!element || !id || started || document.visibilityState !== 'visible') return;
      const rectangle = element.getBoundingClientRect();
      const visibleHeight = Math.min(rectangle.bottom, innerHeight) - Math.max(0, rectangle.top);
      const visibleWidth = Math.min(rectangle.right, innerWidth) - Math.max(0, rectangle.left);
      if (visibleWidth <= 0 || visibleHeight < Math.min(rectangle.height * .25, 80) || visibleHeight <= 0) return;
      started = true;
      observer?.disconnect();
      setValue({ id, state: 'recording' });
      api.exposure(id).then(
        () => { if (mounted) setValue({ id, state: 'recorded' }); },
        (error: unknown) => { if (mounted) setValue({ id, state: 'error', error }); },
      );
    }
    if (typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver(maybeRecord, { threshold: [0, .1, .25, .5] });
      observer.observe(element);
    } else {
      window.addEventListener('scroll', maybeRecord, { passive: true });
    }
    document.addEventListener('visibilitychange', maybeRecord);
    const frame = requestAnimationFrame(maybeRecord);
    return () => {
      mounted = false;
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('scroll', maybeRecord);
      document.removeEventListener('visibilitychange', maybeRecord);
    };
  }, [attempt, heading, id]);

  return {
    state: id && value?.id === id ? value.state : 'waiting',
    error: id && value?.id === id ? value.error : undefined,
    retry: () => setAttempt((count) => count + 1),
  };
}
