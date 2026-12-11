import { Link } from 'react-router';
import { numberText } from '../lib/format';

// Proposed Doha price from the Qatar market-entry study. Nothing is sold or paid for on the site.
export const dohaOffer = { price: 250, currency: 'QAR', grams: 500 } as const;

const arPrice = new Intl.NumberFormat('ar-QA-u-nu-arab', { style: 'currency', currency: dohaOffer.currency, maximumFractionDigits: 0 });
const enPrice = new Intl.NumberFormat('en-QA', { style: 'currency', currency: dohaOffer.currency, maximumFractionDigits: 0 });

export function DohaOffer({ sampleLink }: { sampleLink: string }) {
  return <section className="card offer" aria-labelledby="offer-title">
    <div className="offer-ar">
      <p className="eyebrow">للعائلات في الدوحة</p>
      <h2 id="offer-title">عسل سدر من الأغوار يثبت أصله على كل عبوة</h2>
      <p className="offer-price"><strong>{arPrice.format(dohaOffer.price)}</strong> <span>لعبوة {numberText(dohaOffer.grams)} غ</span></p>
      <p>امسح الرمز على العبوة لترى تقرير الفحص وصور الدفعة وعدد مرات التحقق من الرمز.</p>
      <p className="small subtle">سعر مقترح ضمن دراسة دخول السوق القطري. لا يتم البيع أو الدفع عبر الموقع.</p>
      <Link className="button secondary" to={sampleLink}>اطلب عيّنة</Link>
    </div>
    <div className="offer-en" lang="en" dir="ltr">
      <p className="eyebrow">For families in Doha</p>
      <h2>Sidr honey from the Jordan Valley that proves its origin on every jar</h2>
      <p className="offer-price"><strong>{enPrice.format(dohaOffer.price)}</strong> <span>per {dohaOffer.grams} g jar</span></p>
      <p>Scan the code on the jar to see the lab report, the batch photos and how many times the code has been checked.</p>
      <p className="small subtle">Proposed price from our Qatar market-entry study. Nothing is sold or paid for on this site.</p>
      <Link className="button secondary" to={sampleLink}>Request a sample (Arabic form)</Link>
    </div>
  </section>;
}
