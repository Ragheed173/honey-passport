import { useRef } from 'react';
import { BrandPhoto } from '../../components/BrandPhoto';
import { DohaOffer } from '../../components/DohaOffer';
import { Notice } from '../../components/Feedback';
import { Icon } from '../../components/Icon';
import type { IconName } from '../../components/Icon';
import { ApiError, api, errorCopy, localSeed } from '../../lib/api';
import { useResource } from '../../lib/use-resource';
import SampleForm from './SampleForm';
import TrustQuestion from './TrustQuestion';
import { useTrust } from './use-trust';
import { useExposure } from './use-exposure';

const highlights: Array<[IconName, string, string]> = [
  ['mountain', 'منشأ العسل', 'بلد المنشأ وتفاصيل الدفعة'],
  ['qr', 'رمز لكل عبوة', 'جواز رقمي عند مسح الرمز'],
  ['document', 'بيانات الفحص', 'تقرير الدفعة عند توفره'],
];

export default function LandingPage() {
  const heading = useRef<HTMLHeadingElement>(null);
  const { result, retry } = useResource(api.assignment);
  const assigned = result.status === 'ready' ? result.data.variant : null;
  const trust = useTrust(assigned?.exposure_id);
  // The assigned message stays hidden until the visitor has given the first trust answer.
  const variant = trust.stage === 'before' ? null : assigned;
  const seedPrefix = 'تجريبي · ';
  const demoHeadline = localSeed && variant?.headline_ar.startsWith(seedPrefix);
  const headline = variant?.headline_ar.slice(demoHeadline ? seedPrefix.length : 0);
  const exposure = useExposure(variant?.exposure_id, heading);
  const sampleOpen = Boolean(assigned) && trust.stage === 'done';
  const reloadVariant = () => {
    retry();
    heading.current?.focus();
    heading.current?.scrollIntoView({ block: 'center' });
  };

  return <>
    <section className="shell hero" aria-labelledby="hero-heading">
      <div className="hero-copy">
        <p className="eyebrow">نبع الصفا للعسل الطبيعي
          {demoHeadline ? <span className="pill demo-pill hero-demo">حملة تجريبية</span> : null}
        </p>
        <h1 className={`display${headline && headline.length > 54 ? ' long-headline' : ''}`}
          id="hero-heading" ref={heading} tabIndex={-1}>
          {headline ?? <>عسل سدر فلسطيني<span>من نبع الصفا</span></>}
        </h1>
        <p>{variant?.body_ar ?? 'تعرّف على منشأ عسل السدر وتفاصيل دفعته من جواز العبوة.'}</p>
        {assigned && trust.stage === 'before'
          ? <TrustQuestion phase="before" onSubmit={(score) => trust.save('before', score)} />
          : <div className="cta-row">
            <a href="#sample" className="button primary">اطلب عيّنة</a>
            <a href="#honey-passport" className="button secondary"><Icon name="qr" />جواز العسل</a>
          </div>}
        {assigned && trust.stage === 'after' && exposure.state === 'recorded'
          ? <TrustQuestion phase="after" onSubmit={(score) => trust.save('after', score)} /> : null}
      </div>
      <BrandPhoto variant="jar" hero />
    </section>
    <div className="shell proofs" aria-label="محتويات جواز العسل">
      {highlights.map(([icon, title, caption]) => <div className="proof" key={icon}>
        <span className="icon-tile"><Icon name={icon} /></span><div><strong>{title}</strong><span>{caption}</span></div>
      </div>)}
    </div>
    <div className="shell offer-wrap"><DohaOffer sampleLink="/#sample" /></div>
    <section className="shell route-section" id="honey-passport" aria-labelledby="passport-intro">
      <BrandPhoto reveal />
      <div>
        <p className="eyebrow">جواز العسل</p>
        <h2 className="display section-title" id="passport-intro">من العبوة إلى الدفعة</h2>
        <p className="subtle">افتح كاميرا هاتفك وامسح رمز العبوة لقراءة منشأ العسل ورقم الدفعة وتواريخ الإنتاج، والاطّلاع على تقرير الفحص عند توفره.</p>
        {localSeed ? <div className="cta-row"><a className="button secondary" href={`/p/${'de'.repeat(24)}`}>عرض جواز الدفعة التجريبية</a></div> : null}
      </div>
    </section>
    <section className="shell sample-wrap" id="sample" aria-labelledby="sample-heading" tabIndex={-1}>
      <div>
        <p className="eyebrow">تجربة عسل السدر</p>
        <h2 className="display section-title" id="sample-heading">اطلب عيّنة</h2>
        <p>اختر الطريقة التي تفضّلها للتواصل معك بخصوص العيّنة.</p>
        {localSeed ? <p className="small">دفعة وحملة تجريبيتان. استخدم بيانات تواصل تجريبية.</p> : null}
      </div>
      <div>
        {result.status === 'loading' ? <p role="status">جارٍ تجهيز نموذج العيّنة…</p> : null}
        {result.status === 'error' ? <div className="sample-state">
          <Notice kind="error">{errorCopy(result.error, 'تعذّر تحميل نموذج العيّنة.')}</Notice>
          <button type="button" className="button form-secondary" onClick={reloadVariant}>حاول مرة أخرى</button>
        </div> : null}
        {result.status === 'ready' && !assigned ? <p role="status">طلبات العيّنات غير متاحة حالياً.</p> : null}
        {assigned && !sampleOpen && !(trust.stage === 'after' && exposure.state !== 'recorded') ? <p className="sample-state" role="status">
          <a href="#hero-heading" onClick={() => heading.current?.focus()}>
            {trust.stage === 'before' ? 'أجب عن سؤال الثقة في أعلى الصفحة لعرض الرسالة وفتح النموذج.'
              : 'أجب عن سؤال الثقة بعد قراءة الرسالة لفتح النموذج.'}
          </a>
        </p> : null}
        {variant ? <>
          {exposure.state === 'waiting' ? <p className="sample-state" role="status">
            <a href="#hero-heading">اعرض رسالة العيّنة لفتح النموذج</a>
          </p> : null}
          {exposure.state === 'recording' ? <p className="sample-state" role="status">جارٍ تجهيز إرسال الطلب…</p> : null}
          {exposure.state === 'error' ? <div className="sample-state">
            <Notice kind="error">{errorCopy(exposure.error, 'تعذّر تجهيز الطلب.')}</Notice>
            <button className="button form-secondary" type="button" onClick={() => {
              if (exposure.error instanceof ApiError && (exposure.error.status === 403 || exposure.error.status === 409)) {
                reloadVariant();
              } else {
                exposure.retry();
                heading.current?.scrollIntoView({ block: 'center' });
              }
            }}>حاول مرة أخرى</button>
          </div> : null}
          {sampleOpen ? <SampleForm key={variant.exposure_id} exposureId={variant.exposure_id}
            ready={exposure.state === 'recorded'} refresh={reloadVariant} /> : null}
        </> : null}
      </div>
    </section>
  </>;
}
