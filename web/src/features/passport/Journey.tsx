import { dateText } from '../../lib/format';
import { timesText } from './scan-verdict';
import './journey.css';

type Props = {
  harvestedOn: string | null;
  packedOn: string | null;
  scans?: { count: number; first_on: string | null };
};

type Step = { key: string; title: string; detail: string; date: string | null; done: boolean };

/** The jar's path from the hive to the buyer, built only from fields the passport already carries. */
export function Journey({ harvestedOn, packedOn, scans }: Props) {
  const steps: Step[] = [
    { key: 'harvest', title: 'الحصاد', detail: 'قطف الأقراص من الخلايا', date: harvestedOn, done: Boolean(harvestedOn) },
    { key: 'pack', title: 'التعبئة', detail: 'تعبئة العسل في عبوته وتسجيل الدفعة', date: packedOn, done: Boolean(packedOn) },
    {
      key: 'verify', title: 'التحقق',
      detail: scans && scans.count > 0
        ? `تحقق الناس من الرمز ${timesText(scans.count)}`
        : 'بانتظار أول تحقق من الرمز',
      date: scans?.first_on ?? null, done: Boolean(scans && scans.count > 0),
    },
  ];
  return <section className="card journey" aria-labelledby="journey-title">
    <h2 id="journey-title">رحلة العبوة</h2>
    <ol>{steps.map((step) => <li key={step.key} className={step.done ? 'done' : 'pending'}
      aria-current={!step.done && steps.find((item) => !item.done) === step ? 'step' : undefined}>
      <span className="journey-dot" aria-hidden="true" />
      <div><h3>{step.title}</h3><p className="small subtle">{step.detail}</p>
        <p className="small">{step.date ? <time dateTime={step.date}>{dateText(step.date)}</time> : <span className="subtle">غير متاح</span>}</p></div>
    </li>)}</ol>
  </section>;
}
