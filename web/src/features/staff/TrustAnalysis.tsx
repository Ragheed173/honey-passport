import { useCallback, useMemo } from 'react';
import { analyze } from '@stats';
import type { ArmAnalysis } from '@stats';
import { Loading, Retry } from '../../components/Feedback';
import { Icon } from '../../components/Icon';
import { errorCopy, staffApi } from '../../lib/api';
import type { TrustMetric } from '../../lib/api';
import { changeText, decimalText, numberText, rateText } from '../../lib/format';
import { useResource } from '../../lib/use-resource';
import './trust-analysis.css';

const themeText = { origin: 'المنشأ الفلسطيني', lab_report: 'شفافية الفحص', tasting: 'تجربة الطعم' };
const minimum = 30;

/** Range of the trust change with its average, on a shared scale so messages can be compared. */
function LiftRange({ arm, scale }: { arm: ArmAnalysis['lift']; scale: number }) {
  if (!arm) return <span className="subtle">—</span>;
  const x = (value: number) => 50 + 50 * Math.max(-1, Math.min(1, value / scale));
  return <svg className="lift-range" viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true">
    <line x1="50" x2="50" y1="0" y2="12" className="zero" />
    <line x1={x(arm.low)} x2={x(arm.high)} y1="6" y2="6" className="span" />
    <circle cx={x(arm.mean)} cy="6" r="2.4" className="mean" />
  </svg>;
}

function Table({ rows }: { rows: TrustMetric[] }) {
  const analysis = useMemo(() => analyze(rows.map((row) => ({
    exposed: row.unique_exposed,
    requested: row.unique_requesting,
    trustN: row.n_trust,
    liftSum: row.lift_sum,
    liftSumSquares: row.lift_sum_squares,
  }))), [rows]);
  const scale = Math.max(0.5, ...analysis.arms.flatMap(({ lift }) =>
    lift ? [Math.abs(lift.low), Math.abs(lift.high)] : []));
  const leading = (kind: 'liftWinner' | 'conversionWinner') => analysis[kind] === null ? null : rows[analysis[kind]!];
  const liftWinner = leading('liftWinner');
  const conversionWinner = leading('conversionWinner');
  const anyData = rows.some((row) => row.unique_exposed > 0);

  return <>
    {!anyData ? <p role="status" className="subtle metric-note">لا توجد مشاهدات مسجّلة لهذه النسخة بعد.</p> : null}
    {analysis.smallSample || analysis.smallExposure ? <div className="status caution">
      <Icon name="caution" /><div><h3>العينة صغيرة، النتائج تقديرية</h3>
        <p>لكل رسالة يلزم ما لا يقل عن {numberText(minimum)} إجابة مكتملة (قبل وبعد) و{numberText(minimum)} زائراً قبل أن نعلن رسالة أفضل. الأرقام أدناه وصفية فقط.</p></div>
    </div> : null}
    {liftWinner ? <div className="status registered">
      <Icon name="check" /><div><h3>الأعلى أثراً على الثقة: {themeText[liftWinner.theme]}</h3>
        <p>احتمال أنها الأفضل في رفع الثقة {rateText(analysis.arms[analysis.liftWinner!].lift!.probBest)}.</p></div>
    </div> : null}
    {conversionWinner && conversionWinner !== liftWinner ? <div className="status registered">
      <Icon name="check" /><div><h3>الأعلى في طلب العيّنة: {themeText[conversionWinner.theme]}</h3>
        <p>احتمال أنها الأفضل {rateText(analysis.arms[analysis.conversionWinner!].conversion.probBest)}.</p></div>
    </div> : null}
    {rows.length ? <div className="table-wrap" tabIndex={0} role="region" aria-labelledby="trust-heading">
      <table className="data-table bayes-table">
        <thead><tr>
          <th scope="col">الرسالة</th><th scope="col">الزوار</th><th scope="col">إجابات مكتملة</th>
          <th scope="col">الثقة قبل</th><th scope="col">الثقة بعد</th>
          <th scope="col">التغيّر في الثقة (٩٥٪)</th><th scope="col">احتمال الأفضل في الثقة</th>
          <th scope="col">طلب العيّنة (٩٥٪)</th><th scope="col">احتمال الأفضل في الطلب</th>
        </tr></thead>
        <tbody>{rows.map((row, index) => {
          const { lift, conversion } = analysis.arms[index];
          return <tr key={row.slot}>
            <th scope="row">{themeText[row.theme]}</th>
            <td>{numberText(row.unique_exposed)}</td>
            <td>{numberText(row.n_trust)}</td>
            <td>{decimalText(row.mean_before)}</td>
            <td>{decimalText(row.mean_after)}</td>
            <td>{lift ? <>
              <bdi>{changeText(lift.mean)}</bdi>
              <span className="small subtle"> (<bdi>{changeText(lift.low)}</bdi> إلى <bdi>{changeText(lift.high)}</bdi>)</span>
              <LiftRange arm={lift} scale={scale} />
            </> : <span className="subtle">بيانات غير كافية</span>}</td>
            <td>{rateText(lift?.probBest ?? null)}</td>
            <td>{rateText(conversion.mean)}
              <span className="small subtle"> ({rateText(conversion.low)} – {rateText(conversion.high)})</span></td>
            <td>{rateText(conversion.probBest)}</td>
          </tr>;
        })}</tbody>
      </table>
    </div> : null}
  </>;
}

export default function TrustAnalysis({ experimentId, token }: { experimentId: string; token: string }) {
  const load = useCallback((signal: AbortSignal) => staffApi.trustMetrics(experimentId, token, signal),
    [experimentId, token]);
  const { result, retry } = useResource(load);
  return <section className="card trust-analysis" aria-labelledby="trust-heading">
    <div className="card-heading"><div>
      <h2 id="trust-heading">أثر الرسائل على الثقة (تحليل بايزي)</h2>
      <p className="small subtle">يُسأل كل زائر عن ثقته بالعسل قبل الرسالة وبعدها، والرسالة تُوزَّع عشوائياً.</p>
    </div></div>
    {result.status === 'loading' ? <Loading text="جارٍ تحميل نتائج الثقة…" /> : null}
    {result.status === 'error' ? <Retry text={errorCopy(result.error, 'تعذّر تحميل نتائج الثقة.')} retry={retry} /> : null}
    {result.status === 'ready' ? <Table rows={result.data} /> : null}
    <details className="how-to-read">
      <summary>كيف تُقرأ النتائج؟</summary>
      <ul>
        <li><strong>التغيّر في الثقة</strong> هو متوسط (الإجابة بعد − الإجابة قبل) على مقياس من ١ إلى ٧. القيمة الموجبة تعني أن الرسالة رفعت الثقة. المدى بين القوسين فاصل موثوقية ٩٥٪، فإذا شمل الصفر فقد لا يكون هناك أثر حقيقي.</li>
        <li><strong>احتمال الأفضل</strong> هو احتمال أن تكون هذه الرسالة الأقوى بين الرسائل الثلاث بحسب البيانات الحالية، وليس نسبة الزوار.</li>
        <li><strong>لماذا التوزيع عشوائي؟</strong> لأن اختيار الرسالة بالقرعة يجعل المجموعات متشابهة في كل شيء آخر، فنعزو الفرق في الثقة إلى الرسالة نفسها وليس إلى نوع الزوار.</li>
        <li><strong>حدود العينة:</strong> هذه إشارة بحثية مجمّعة من عينة صغيرة اختارت المشاركة بنفسها، وليست قياساً للسوق القطري كله. لا نعلن رسالة فائزة قبل {numberText(minimum)} إجابة مكتملة لكل رسالة، ولا يُحفظ أي اسم أو تواصل مع إجابات الثقة.</li>
      </ul>
    </details>
  </section>;
}
