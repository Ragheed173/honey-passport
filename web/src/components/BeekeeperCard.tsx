import { useEffect, useState } from 'react';
import type { PublicBeekeeper } from '../lib/api';
import './beekeeper.css';

export function BeekeeperCard({ card, refresh, preview = false }: {
  card: PublicBeekeeper; refresh?: () => void; preview?: boolean;
}) {
  const [failedUrl, setFailedUrl] = useState('');
  const [expiredUrl, setExpiredUrl] = useState('');
  const url = card.portrait?.url;
  const ttl = card.portrait?.expires_in;
  useEffect(() => {
    if (!url || !ttl) return;
    const timer = window.setTimeout(() => setExpiredUrl(url), Math.max(0, ttl - 5) * 1000);
    return () => window.clearTimeout(timer);
  }, [url, ttl]);
  const unavailable = Boolean(url && (failedUrl === url || expiredUrl === url));
  return <section className="card beekeeper-card" aria-label={preview ? 'معاينة بطاقة مربّي الدفعة' : 'تعرّف على مربّي دفعتك'}>
    <div className="beekeeper-heading"><p className="eyebrow">حكاية من المنحل</p>
      <h2>تعرّف على مربّي دفعتك</h2>
    </div>
    {card.is_demo && <p className="beekeeper-demo">شخصية وقصة خياليتان للتجربة{url ? ' · الصورة تجريبية وليست لنحّال حقيقي' : ''}</p>}
    <div className={'beekeeper-body' + (url ? ' with-portrait' : '')}>
      {url && <figure className="beekeeper-portrait">
        {unavailable ? <div className="beekeeper-image-fallback"><p>الصورة غير متاحة أو انتهت صلاحية رابطها.</p>
          {refresh && <button className="button text-button" type="button" onClick={refresh}>تحديث صورة المربّي</button>}
        </div> : <img src={url} alt={card.is_demo ? 'صورة تجريبية لشخصية خيالية' : 'صورة ' + card.display_name + ' أرفقها المنتج'}
          width={240} height={280} decoding="async" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedUrl(url)} />}
      </figure>}
      <div className="beekeeper-story"><h3><bdi>{card.display_name}</bdi></h3>
        {card.locality_ar && <p className="beekeeper-locality"><bdi>{card.locality_ar}</bdi></p>}
      </div>
    </div>
    <p className="beekeeper-narrative">{card.story_ar}</p>
    <p className="beekeeper-attribution">القصة والصورة يقدّمهما المنتج. هذه البطاقة للتعريف بالمربّي، ولا تمثّل تحققاً مستقلاً من الهوية أو أصالة العسل.</p>
  </section>;
}
