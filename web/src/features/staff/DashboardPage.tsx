import { useCallback, useState } from 'react';
import { Link, Navigate } from 'react-router';
import { Loading, Notice, Retry } from '../../components/Feedback';
import { Icon } from '../../components/Icon';
import type { IconName } from '../../components/Icon';
import { errorCopy, staffApi } from '../../lib/api';
import type { Metric } from '../../lib/api';
import { numberText, rateText } from '../../lib/format';
import { useResource } from '../../lib/use-resource';
import { signOut, useStaffSession } from './session';
import TrustAnalysis from './TrustAnalysis';

const themeText = { origin: 'المنشأ الفلسطيني', lab_report: 'شفافية الفحص', tasting: 'تجربة الطعم' };
const versionState = { draft: 'مسودة', active: 'نشطة', closed: 'مغلقة' };
const periods = [7, 30, 90] as const;
type Days = typeof periods[number];

function Summary({ metrics, scans }: {
  metrics?: Metric[]; scans?: { first_scans: number; repeat_scans: number };
}) {
  const totals = metrics?.reduce((all, item) => ({
    exposed: all.exposed + item.unique_exposed, requested: all.requested + item.unique_requesting,
  }), { exposed: 0, requested: 0 });
  const figures: Array<[IconName, string, string]> = [
    ['people', 'الزوار الفريدون', totals ? numberText(totals.exposed) : '—'],
    ['drop', 'طلبات العيّنات', totals ? numberText(totals.requested) : '—'],
    ['chart', 'نسبة طلب العيّنة', rateText(totals?.exposed ? totals.requested / totals.exposed : null)],
    ['qr', 'مسحات الرموز', scans ? numberText(scans.first_scans + scans.repeat_scans) : '—'],
  ];
  return <dl className="metrics" aria-label="ملخص المؤشرات">
    {figures.map(([icon, label, value]) => <div className="card" key={icon}>
      <dt><Icon name={icon} />{label}</dt><dd>{value}</dd>
    </div>)}
  </dl>;
}

function Comparison({ rows }: { rows: Metric[] }) {
  const exposed = rows.reduce((sum, row) => sum + row.unique_exposed, 0);
  const low = exposed > 0 && rows.some((row) => row.unique_exposed < 30);
  return <section className="card" aria-labelledby="variants-heading">
    <div className="card-heading"><div>
      <h2 id="variants-heading">أداء الرسائل</h2>
      <p className="small subtle">تُقاس نسبة طلب العيّنة من مجموع الزوار الذين شاهدوا كل رسالة في هذه النسخة.</p>
    </div></div>
    {exposed === 0 ? <p role="status" className="subtle metric-note">لا توجد مشاهدات مسجّلة لهذه النسخة بعد.</p> : null}
    {low ? <div className="status caution">
      <Icon name="caution" /><div><h3>حجم الزيارات محدود</h3>
        <p>هناك رسالة واحدة على الأقل شاهدها أقل من ٣٠ زائراً. النسب وصفية حالياً.</p></div>
    </div> : null}
    {rows.length ? <div className="table-wrap" tabIndex={0} role="region" aria-labelledby="variants-heading">
      <table className="data-table">
        <thead><tr><th scope="col">الرسالة</th><th scope="col">الزوار</th><th scope="col">الطلبات</th><th scope="col">النسبة</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.slot}>
          <th scope="row">{themeText[row.theme]}</th><td>{numberText(row.unique_exposed)}</td>
          <td>{numberText(row.unique_requesting)}</td><td>{rateText(row.conversion_rate)}
            {row.conversion_rate !== null ? <meter className="conversion-meter" aria-hidden="true" min={0} max={1} value={row.conversion_rate} /> : null}
          </td>
        </tr>)}</tbody>
      </table>
    </div> : null}
  </section>;
}

function ScanBreakdown({ first, repeat }: { first: number; repeat: number }) {
  const total = first + repeat;
  const width = total ? 100 * first / total : 0;
  return <div>
    {!total ? <p className="subtle" role="status">لا توجد مسحات في الفترة المحددة.</p> : null}
    {total ? <svg className="scan-meter" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
      <rect width="100" height="4" fill="#dcaa59" />
      <rect width={width} height="4" fill="#925023" />
    </svg> : null}
    <dl className="scan-breakdown">
      <div><dt><i className="swatch" aria-hidden="true" />أول مسح</dt><dd>{numberText(first)}</dd></div>
      <div><dt><i className="swatch repeat" aria-hidden="true" />مسح لاحق</dt><dd>{numberText(repeat)}</dd></div>
    </dl>
  </div>;
}

function DashboardData({ producer, token }: { producer: string; token: string }) {
  const [days, setDays] = useState<Days>(30);
  const [selected, setSelected] = useState('');
  const loadVersions = useCallback((signal: AbortSignal) => staffApi.experiments(producer, token, signal),
    [producer, token]);
  const versions = useResource(loadVersions);
  const available = versions.result.status === 'ready' ? versions.result.data : undefined;
  const experiment = available?.find(({ id }) => id === selected) ??
    available?.find(({ status }) => status === 'active') ?? available?.[0];
  const experimentId = experiment?.id;
  const loadMetrics = useCallback((signal: AbortSignal) =>
    staffApi.experimentMetrics(experimentId!, token, signal), [experimentId, token]);
  const metrics = useResource(loadMetrics, Boolean(experimentId));
  const loadScans = useCallback((signal: AbortSignal) => staffApi.scans(producer,
    new Date(Date.now() - days * 86_400_000).toISOString(), token, signal), [producer, days, token]);
  const scans = useResource(loadScans);
  return <>
    {available?.length ? <div className="card-heading version-control">
      <div className="field"><label htmlFor="experiment-version">نسخة التجربة</label>
        <select id="experiment-version" value={experimentId} onChange={(event) => setSelected(event.target.value)}>
          {available.map(({ id, version, status }) => <option key={id} value={id}>
            {numberText(version)} · {versionState[status]}
          </option>)}
        </select>
      </div>
    </div> : null}
    <Summary metrics={metrics.result.status === 'ready' ? metrics.result.data : undefined}
      scans={scans.result.status === 'ready' ? scans.result.data : undefined} />
    <div className="dashboard-grid">
      {versions.result.status === 'loading' || (experiment && metrics.result.status === 'loading')
        ? <Loading text="جارٍ تحميل أداء الرسائل…" /> : null}
      {versions.result.status === 'error'
        ? <Retry text={errorCopy(versions.result.error, 'تعذّر الوصول إلى نسخ التجربة.')} retry={versions.retry} /> : null}
      {available && available.length === 0 ? <div className="card empty">
        <h2>لا توجد نسخ للتجربة</h2><p className="subtle">تظهر المقارنة عند إضافة تجربة لهذا المنتج.</p>
      </div> : null}
      {experiment && metrics.result.status === 'error'
        ? <Retry text={errorCopy(metrics.result.error, 'تعذّر تحميل نتائج الرسائل.')} retry={metrics.retry} /> : null}
      {experiment && metrics.result.status === 'ready' ? <Comparison rows={metrics.result.data} /> : null}
      {experiment ? <TrustAnalysis key={experiment.id} experimentId={experiment.id} token={token} /> : null}
      <section className="card" aria-labelledby="scan-heading">
        <div className="card-heading"><div><h2 id="scan-heading">نشاط مسح الرموز</h2>
          <p className="small subtle">اختر فترة المسح.</p></div>
        </div>
        <div className="periods" role="group" aria-label="فترة المسح">
          {periods.map((period) => <button className="button secondary" type="button" key={period}
            aria-pressed={days === period} onClick={() => setDays(period)}>
            {numberText(period)} {period === 7 ? 'أيام' : 'يوماً'}
          </button>)}
        </div>
        <div className="scan-data">
          {scans.result.status === 'loading' ? <p role="status">جارٍ تحميل المسحات…</p> : null}
          {scans.result.status === 'error' ? <Retry text={errorCopy(scans.result.error, 'تعذّر تحميل المسحات.')}
            retry={scans.retry} /> : null}
          {scans.result.status === 'ready' ? <ScanBreakdown first={scans.result.data.first_scans}
            repeat={scans.result.data.repeat_scans} /> : null}
        </div>
      </section>
    </div>
  </>;
}

function StaffDashboard({ token }: { token: string }) {
  const [selection, setSelection] = useState('');
  const [leaving, setLeaving] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  const load = useCallback((signal: AbortSignal) => staffApi.producers(token, signal), [token]);
  const { result, retry } = useResource(load);
  const producers = result.status === 'ready' ? result.data : undefined;
  const producer = producers?.find((item) => item.id === selection) ?? producers?.[0];
  return <section className="shell inner-page" aria-labelledby="dashboard-title">
    <div className="page-heading">
      <div><h1 className="display" id="dashboard-title">لوحة التحكم</h1>
        <p className="subtle">نتائج الرسائل التسويقية ونشاط جواز العسل</p></div>
      <div className="dashboard-actions">
        <Link className="button secondary" to="/radar">رادار التحقق الحي</Link>
        <Link className="button secondary" to="/producer">بوابة المنتج</Link>
        <button className="button secondary" type="button" disabled={leaving} onClick={async () => {
        setLeaving(true);
        setLogoutError(false);
        try { await signOut(); } catch { setLogoutError(true); } finally { setLeaving(false); }
        }}>{leaving ? 'جارٍ تسجيل الخروج…' : 'تسجيل الخروج'}</button>
      </div>
    </div>
    {logoutError ? <Notice kind="error">تعذّر إنهاء الجلسة. حاول تسجيل الخروج مرة أخرى.</Notice> : null}
    {result.status === 'loading' ? <Loading /> : null}
    {result.status === 'error' ? <Retry text={errorCopy(result.error, 'تعذّر الوصول إلى حسابات المنتجين.')} retry={retry} /> : null}
    {producers?.length === 0 ? <div className="card empty"><h2>لا توجد صلاحية لعرض أي منتج</h2>
      <p className="subtle">اطلب من مسؤول المشروع إضافة حسابك إلى فريق المنتج.</p></div> : null}
    {producer && producers ? <>
      <div className="card-heading producer-control">
        {producers.length > 1 ? <div className="field"><label htmlFor="producer">المنتج</label>
          <select id="producer" value={producer.id} onChange={(event) => setSelection(event.target.value)}>
            {producers.map((item) => <option key={item.id} value={item.id}>{item.name_ar}</option>)}
          </select>
        </div> : <p className="subtle"><bdi>{producer.name_ar || producer.name_en}</bdi></p>}
        {producer.slug === 'naba-al-safa-demo' ? <span className="pill demo-pill">بيانات محلية تجريبية</span> : null}
      </div>
      <DashboardData key={producer.id} producer={producer.id} token={token} />
    </> : null}
  </section>;
}

export default function DashboardPage() {
  const state = useStaffSession();
  if (state.status === 'loading') return <div className="shell inner-page"><Loading text="جارٍ استعادة جلسة الفريق…" /></div>;
  if (state.status === 'unconfigured') return <div className="shell inner-page">
    <h1 className="display section-title">لوحة التحكم</h1>
    <Notice kind="error">لم تُهيّأ خدمة تسجيل الدخول في هذه البيئة.</Notice>
    <Link to="/login" className="button secondary">دخول الفريق</Link>
  </div>;
  if (!state.session) return <Navigate to="/login" replace />;
  return <StaffDashboard key={state.session.user.id} token={state.session.access_token} />;
}
