import { useCallback, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Loading, Notice, Retry } from '../../components/Feedback';
import { Icon } from '../../components/Icon';
import { api, errorCopy } from '../../lib/api';
import type { CodeStatus, Passport } from '../../lib/api';
import { dateText, numberText } from '../../lib/format';
import { useResource } from '../../lib/use-resource';
import { completeScan, pendingScan, scanStorageKey } from './scan-identity';
import { scanVerdict, type ScanSummary } from './scan-verdict';
import { ReviewForm, ReviewSummaryCard, type ReviewSummary } from './Reviews';
import { BeekeeperCard } from '../../components/BeekeeperCard';
import { DohaOffer } from '../../components/DohaOffer';
import { Journey } from './Journey';
import { AskPassport } from './AskPassport';

const statusCopy = {
  registered: ['check', 'الرمز مسجّل', 'يرتبط رمز العبوة بالدفعة المعروضة أدناه.'],
  previously_scanned: ['caution', 'سبق مسح هذا الرمز', 'قد يكون أحدهم مسح العبوة نفسها من قبل. راجع رقم الدفعة على العبوة، وتواصل مع البائع إذا لاحظت اختلافاً.'],
  unknown: ['unknown', 'الرمز غير معروف', 'لا توجد دفعة منشورة مرتبطة بهذا الرمز. أعد مسح الرمز على العبوة أو تواصل مع البائع.'],
} as const;

function StatusBanner({ status }: { status: CodeStatus }) {
  const [icon, title, description] = statusCopy[status];
  return <div className={`status ${status}`} role="status">
    <Icon name={icon} /><div><h2>{title}</h2><p>{description}</p></div>
  </div>;
}

function VerdictBanner({ scans, mine }: { scans: ScanSummary; mine: boolean }) {
  const { tone, icon, title, description } = scanVerdict(scans, mine);
  return <div className={`status ${tone}`} role="status">
    <Icon name={icon} /><div><h2>{title}</h2><p>{description}</p></div>
  </div>;
}

function DateValue({ value }: { value: string | null }) {
  return value ? <time dateTime={value}>{dateText(value)}</time> : <>غير متاح</>;
}

type Known = Exclude<Passport, { status: 'unknown' }>;

function Evidence({ passport, receivedAt, refresh }: {
  passport: Known; receivedAt: number; refresh: () => void;
}) {
  const photos = passport.attachments.filter((item) => item.kind === 'photo');
  const report = passport.attachments.find((item) => item.kind === 'lab_report');
  const [selected, setSelected] = useState(0);
  const [failedUrl, setFailedUrl] = useState<string>();
  const [expiredNotice, setExpiredNotice] = useState(false);
  const photo = photos[selected] ?? photos[0];

  return <>
    <section className="card evidence-row">
      <span className="icon-tile"><Icon name="document" /></span>
      <div>
        {report ? <>
          <h2>تقرير فحص الدفعة</h2><p className="subtle">ملف PDF أرفقه المنتج بهذه الدفعة.</p>
          <a className="button secondary" href={report.url} target="_blank" rel="noreferrer"
            onClick={(event) => {
              if (Date.now() >= receivedAt + (report.expires_in - 10) * 1000) {
                event.preventDefault();
                setExpiredNotice(true);
              }
            }}>تنزيل تقرير الفحص</a>
          {expiredNotice ? <div className="sample-state">
            <p role="status">انتهت صلاحية رابط التقرير.</p>
            <button type="button" className="button text-button" onClick={() => { setExpiredNotice(false); refresh(); }}>
              تحديث المرفقات
            </button>
          </div> : null}
        </> : <>
          <h2>تقرير الفحص غير متاح</h2><p className="subtle">لا يوجد تقرير منشور لهذه الدفعة حالياً.</p>
        </>}
      </div>
    </section>
    <section className="card gallery" aria-label="صور الدفعة">
      <h2 className="gallery-title">صور الدفعة</h2>
      {photo ? <>
        {failedUrl === photo.url ? <div>
          <p className="subtle">تعذّر عرض الصورة.</p>
          <button className="button text-button" type="button" onClick={refresh}>تحديث المرفقات</button>
        </div> : <figure className="photo evidence-photo">
          <img src={photo.url} alt={`صورة الدفعة ${numberText(selected + 1)} المرفقة من المنتج`}
            width={720} height={540} loading="lazy" decoding="async" referrerPolicy="no-referrer"
            onError={() => setFailedUrl(photo.url)} />
        </figure>}
        {photos.length > 1 ? <div className="gallery-controls">
          {photos.map((item, index) => <button className="button secondary" type="button"
            key={item.url} aria-pressed={index === selected} onClick={() => setSelected(index)}>
            {numberText(index + 1)}
          </button>)}
        </div> : null}
      </> : <p className="subtle">لا توجد صور منشورة لهذه الدفعة حالياً.</p>}
    </section>
  </>;
}

function PassportView({ code }: { code: string }) {
  const load = useCallback(async (signal: AbortSignal) => ({
    passport: code.length <= 128 ? await api.lookup(code, signal) : { status: 'unknown' as const },
    receivedAt: Date.now(),
  }), [code]);
  const { result, retry } = useResource(load);
  const initial = result.status === 'ready' ? result.data.passport : undefined;
  const busy = useRef(false);
  const id = useRef<string | undefined>(undefined);
  const [reviews, setReviews] = useState<ReviewSummary>();
  const [action, setAction] = useState<
    { state: 'idle' | 'sending' } | { state: 'success'; status: CodeStatus; scans?: ScanSummary } | { state: 'error'; error: unknown }
  >({ state: 'idle' });

  async function scan() {
    if (busy.current || !initial || initial.status === 'unknown' || action.state === 'success') return;
    busy.current = true;
    setAction({ state: 'sending' });
    try {
      const key = await scanStorageKey(code);
      id.current = pendingScan(key, id.current);
      const response = await api.recordScan(code, id.current);
      completeScan(key);
      setAction({ state: 'success', status: response.status, scans: response.scans });
    } catch (error) {
      setAction({ state: 'error', error });
    } finally {
      busy.current = false;
    }
  }

  const status = action.state === 'success' ? action.status : initial?.status;
  const mine = action.state === 'success' && Boolean(action.scans);
  const scans = mine && action.state === 'success' ? action.scans
    : initial && initial.status !== 'unknown' ? initial.scans : undefined;
  return <section className="narrow inner-page" aria-labelledby="passport-title">
    <div className="page-heading"><div>
      <h1 id="passport-title" className="display">جواز العسل</h1>
      <p className="subtle">منشأ العبوة وتفاصيل دفعتها</p>
    </div></div>
    {result.status === 'loading' ? <Loading text="جارٍ تحميل الجواز…" /> : null}
    {result.status === 'error' ? <Retry text={errorCopy(result.error, 'جرّب فتح الجواز مرة أخرى.')} retry={retry} /> : null}
    {initial && status ? initial.status !== 'unknown' && status !== 'unknown' && scans
      ? <VerdictBanner scans={scans} mine={mine} />
      : <StatusBanner status={initial.status === 'unknown' ? 'unknown' : status} /> : null}
    {initial && (initial.status === 'unknown' || status === 'unknown') ? <div className="card empty">
      <h2>تحقّق من الرمز على العبوة</h2>
      <p className="subtle">امسح الرمز مجدداً بكاميرا الهاتف وافتح الرابط الذي يظهر.</p>
      <Link to="/" className="button secondary">العودة للرئيسية</Link>
    </div> : null}
    {result.status === 'ready' && initial && initial.status !== 'unknown' && status !== 'unknown' ? <div className="passport-grid">
      <div className="passport-info">
        <article className="card batch-title">
          <p className="eyebrow">تفاصيل الدفعة</p><h2>{initial.batch.product_name_ar}</h2>
          <p className="subtle"><bdi>{initial.producer.name_ar || initial.producer.name_en}</bdi></p>
          <dl className="field-list">
            <div><dt>رقم الدفعة</dt><dd><bdi dir="ltr">{initial.batch.number}</bdi></dd></div>
            <div><dt>بلد المنشأ</dt><dd><bdi>{initial.batch.origin_ar}</bdi></dd></div>
            <div><dt>تاريخ الحصاد</dt><dd><DateValue value={initial.batch.harvested_on} /></dd></div>
            <div><dt>تاريخ التعبئة</dt><dd><DateValue value={initial.batch.packed_on} /></dd></div>
            {scans ? <>
              <div><dt>مرات التحقق</dt><dd>{numberText(scans.count)}</dd></div>
              <div><dt>أول تحقق</dt><dd>{scans.first_on ? <DateValue value={scans.first_on} /> : 'لم يُمسح بعد'}</dd></div>
            </> : null}
          </dl>
          {initial.batch.notes_ar ? <p className="small subtle">{initial.batch.notes_ar}</p> : null}
          <div className="scan-action">
            {action.state === 'error' ? <Notice kind="error">{errorCopy(action.error, 'تعذّر تسجيل المسح. يمكنك إعادة المحاولة.')}</Notice> : null}
            {action.state === 'success' && id.current ? <>
              <p role="status" className="subtle small">تم تسجيل هذا المسح.</p>
              <ReviewForm code={code} scanId={id.current} onRecorded={setReviews} />
            </>
              : <button className="button primary" type="button" onClick={() => void scan()} disabled={action.state === 'sending'}>
                <Icon name="qr" />{action.state === 'sending' ? 'جارٍ تسجيل المسح…' : action.state === 'error' ? 'أعد تسجيل المسح' : 'سجّل مسح العبوة'}
              </button>}
          </div>
        </article>
        <Journey harvestedOn={initial.batch.harvested_on} packedOn={initial.batch.packed_on} scans={scans} />
        <AskPassport code={code} />
        <ReviewSummaryCard reviews={reviews ?? initial.reviews} />
        {initial.beekeeper && <BeekeeperCard card={initial.beekeeper} refresh={retry} />}
      </div>
      <div className="passport-info"><Evidence passport={initial} receivedAt={result.data.receivedAt} refresh={retry} /></div>
    </div> : null}
    {result.status === 'ready' && initial && initial.status !== 'unknown' && status !== 'unknown'
      ? <div className="offer-wrap"><DohaOffer sampleLink="/#sample" /></div> : null}
  </section>;
}

export default function PassportPage() {
  const code = (useParams().code ?? '').trim().toLowerCase();
  return <PassportView key={code} code={code} />;
}
