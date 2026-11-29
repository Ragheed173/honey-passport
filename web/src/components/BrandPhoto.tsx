import { useEffect, useId, useRef, useState } from 'react';

export const logo = '/brand/naba-al-safa-original.png';

function AmberSeal() {
  const gradient = useId();
  return <svg className="hero-mark" viewBox="0 0 100 100" aria-hidden="true">
    <defs><linearGradient id={gradient} x2="1" y2="1">
      <stop stopColor="#fff1bd" /><stop offset=".62" stopColor="#ffc778" /><stop offset="1" stopColor="#d58d37" />
    </linearGradient></defs>
    <path className="drop" fill={`url(#${gradient})`} d="M50 28c8 13 14 19 14 28a14 14 0 0 1-28 0c0-9 6-15 14-28Z" />
    <path className="hex" pathLength="100" fill="none" stroke={`url(#${gradient})`} strokeWidth="1.25"
      d="m50 16 29 17v34L50 84 21 67V33Z" />
  </svg>;
}

export function BrandPhoto({ variant = 'honey', hero = false, reveal = false }: {
  variant?: 'jar' | 'honey'; hero?: boolean; reveal?: boolean;
}) {
  const element = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!reveal || !element.current || !('IntersectionObserver' in window) ||
      matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const observation = new IntersectionObserver(([entry]) => {
      if (entry.intersectionRatio >= .2) {
        setVisible(true);
        observation.disconnect();
      }
    }, { threshold: .2 });
    observation.observe(element.current);
    return () => observation.disconnect();
  }, [reveal]);
  const jar = variant === 'jar';
  const stem = jar ? 'sidr-jar-mockup' : 'sidr-honey-detail';
  return <figure className={`photo${hero ? ' hero-photo' : ''}${visible ? ' reveal-on' : ''}`} ref={element}>
    <img src={`/brand/${stem}-768.webp`}
      srcSet={`/brand/${stem}-768.webp 768w, /brand/${stem}-1440.webp 1440w`}
      sizes="(max-width: 639px) calc(100vw - 32px), 630px"
      width={1440} height={1080} decoding="async" loading={hero ? 'eager' : 'lazy'}
      fetchPriority={hero ? 'high' : undefined}
      alt={jar ? 'عبوة توضيحية لعسل السدر تحمل شعار نبع الصفا' : 'عسل كهرماني يتدفق من ملعقة خشبية إلى وعاء حجري'} />
    {jar ? <img className="jar-mark" src={logo} alt="" width={741} height={733} /> : null}
    {hero ? <AmberSeal /> : null}
    <figcaption className="photo-caption">{jar ? 'تصميم عبوة تجريبي' : 'صورة توضيحية'}</figcaption>
  </figure>;
}
