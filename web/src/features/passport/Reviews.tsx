import { useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Notice } from '../../components/Feedback';
import { ApiError, api, errorCopy } from '../../lib/api';
import type { Passport } from '../../lib/api';
import { decimalText, numberText } from '../../lib/format';
import './reviews.css';

export type ReviewSummary = Extract<Passport, { reviews: unknown }>['reviews'];
type Tag = ReviewSummary['tags'][number]['tag'];

/** Below this many ratings an average says more about one person than about the honey. */
export const reviewsForAverage = 3;
const maxTags = 3;

export const tagCopy: Record<Tag, string> = {
  rich_taste: 'طعم غني',
  thick: 'قوام كثيف',
  natural: 'يبدو طبيعياً',
  aroma: 'رائحة زكية',
  worth_price: 'يستحق سعره',
};

function Stars({ value }: { value: number }) {
  const full = Math.round(value);
  return <span className="stars" aria-hidden="true">
    {[1, 2, 3, 4, 5].map((star) => <span key={star} className={star <= full ? 'on' : ''}>★</span>)}
  </span>;
}

function ratingsText(count: number) {
  if (count === 1) return 'تقييم موثّق واحد';
  if (count === 2) return 'تقييمان موثّقان';
  if (count <= 10) return `${numberText(count)} تقييمات موثّقة`;
  return `${numberText(count)} تقييماً موثّقاً`;
}

export function ReviewSummaryCard({ reviews }: { reviews: ReviewSummary }) {
  const enough = reviews.count >= reviewsForAverage && reviews.average !== null;
  return <section className="card reviews-card" aria-labelledby="reviews-title">
    <p className="eyebrow">تقييمات المشترين</p>
    <h2 id="reviews-title">{reviews.count === 0 ? 'لا توجد تقييمات بعد' : ratingsText(reviews.count)}</h2>
    {enough ? <p className="rating-line">
      <strong className="rating-value">{decimalText(reviews.average)}</strong>
      <Stars value={reviews.average ?? 0} />
      <span className="visually-hidden">من ٥ نجوم</span>
    </p> : null}
    {reviews.count > 0 && !enough
      ? <p className="subtle small">التقييمات قليلة حتى الآن، لذلك لا نعرض متوسطاً بعد.</p> : null}
    {reviews.tags.length ? <ul className="tag-counts" aria-label="ما ذكره المشترون">
      {reviews.tags.map(({ tag, count }) => <li key={tag}>{tagCopy[tag]} <bdi>({numberText(count)})</bdi></li>)}
    </ul> : null}
    <p className="subtle small">
      {reviews.count === 0 ? 'امسح رمز عبوتك وسجّل المسح لتكون أول من يقيّم. ' : ''}
      لا يقيّم إلا من سجّل مسح رمز عبوة حقيقية، ولكل عبوة تقييم واحد من كل جهاز.
    </p>
  </section>;
}

export function ReviewForm({ code, scanId, onRecorded }: {
  code: string; scanId: string; onRecorded: (reviews: ReviewSummary) => void;
}) {
  const id = useId();
  const busy = useRef(false);
  const [rating, setRating] = useState(0);
  const [tags, setTags] = useState<Tag[]>([]);
  const [state, setState] = useState<
    { kind: 'idle' | 'sending' | 'done' | 'already' } | { kind: 'error'; error: unknown }
  >({ kind: 'idle' });

  function toggle(tag: Tag) {
    setTags((current) => current.includes(tag) ? current.filter((item) => item !== tag)
      : current.length < maxTags ? [...current, tag] : current);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current || rating === 0) return;
    busy.current = true;
    setState({ kind: 'sending' });
    try {
      const result = await api.recordReview({ code, scan_id: scanId, rating, tags });
      onRecorded(result.reviews);
      setState({ kind: 'done' });
    } catch (error) {
      setState(error instanceof ApiError && error.status === 409 ? { kind: 'already' } : { kind: 'error', error });
    } finally {
      busy.current = false;
    }
  }

  if (state.kind === 'done') {
    return <p role="status" className="review-done">شكراً، أضيف تقييمك إلى تقييمات المشترين.</p>;
  }
  if (state.kind === 'already') {
    return <p role="status" className="review-done">سبق أن قيّمت هذه العبوة من هذا الجهاز.</p>;
  }
  return <form className="review-form" onSubmit={(event) => void submit(event)} aria-labelledby={id + '-title'}>
    <h3 id={id + '-title'}>جرّبت العسل؟ قيّمه</h3>
    <fieldset>
      <legend>كم نجمة تعطيه؟</legend>
      <div className="star-scale">
        {[1, 2, 3, 4, 5].map((value) => <label key={value} className={value <= rating ? 'chosen' : ''}>
          <input type="radio" name={id + '-rating'} value={value} checked={rating === value}
            onChange={() => setRating(value)} />
          <span aria-hidden="true">★</span><span className="visually-hidden">{numberText(value)} من ٥</span>
        </label>)}
      </div>
    </fieldset>
    <fieldset>
      <legend>ما الذي لاحظته؟ <span className="subtle small">(حتى ٣، اختياري)</span></legend>
      <div className="tag-choices">
        {(Object.keys(tagCopy) as Tag[]).map((tag) => <button key={tag} type="button"
          className="tag-choice" aria-pressed={tags.includes(tag)} onClick={() => toggle(tag)}
          disabled={!tags.includes(tag) && tags.length >= maxTags}>
          {tagCopy[tag]}
        </button>)}
      </div>
    </fieldset>
    {state.kind === 'error' ? <Notice kind="error">{errorCopy(state.error, 'تعذّر حفظ التقييم. أعد المحاولة.')}</Notice> : null}
    <button className="button primary" type="submit" disabled={rating === 0 || state.kind === 'sending'}>
      {state.kind === 'sending' ? 'جارٍ الحفظ…' : 'أرسل التقييم'}
    </button>
  </form>;
}
