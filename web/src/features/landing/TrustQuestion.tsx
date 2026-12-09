import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Notice } from '../../components/Feedback';
import { errorCopy } from '../../lib/api';
import { numberText } from '../../lib/format';
import './trust.css';

// The same wording is used before and after the message. Only the lead-in changes.
const question = 'إلى أي درجة تثق بأن عسل السدر من «نبع الصفا» أصلي وعالي الجودة؟';
const lead = {
  before: 'قبل أن نعرض لك رسالتنا، أجب عن سؤال واحد.',
  after: 'بعد قراءة الرسالة، أجب عن السؤال نفسه مرة أخرى.',
} as const;
const scale = [1, 2, 3, 4, 5, 6, 7];

export default function TrustQuestion({ phase, onSubmit }: {
  phase: 'before' | 'after'; onSubmit: (score: number) => Promise<void>;
}) {
  const name = useId();
  const heading = useRef<HTMLParagraphElement>(null);
  const [score, setScore] = useState<number>();
  const [status, setStatus] = useState<'idle' | 'saving'>('idle');
  const [error, setError] = useState<unknown>();
  useEffect(() => { if (phase === 'after') heading.current?.focus(); }, [phase]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (score === undefined || status === 'saving') return;
    setStatus('saving');
    setError(undefined);
    try { await onSubmit(score); } catch (cause) { setError(cause); setStatus('idle'); }
  }

  return <form className="trust-card" onSubmit={submit} aria-labelledby={`${name}-lead`}>
    <p className="small subtle" id={`${name}-lead`} ref={heading} tabIndex={-1}>{lead[phase]}</p>
    <fieldset disabled={status === 'saving'}>
      <legend>{question}</legend>
      <div className="trust-scale" role="radiogroup" aria-label={question}>
        {scale.map((value) => <label key={value} className={score === value ? 'chosen' : undefined}>
          <input type="radio" name={name} value={value} checked={score === value}
            onChange={() => setScore(value)} />
          <span>{numberText(value)}</span>
        </label>)}
      </div>
      <div className="trust-ends" aria-hidden="true"><span>لا أثق إطلاقاً</span><span>أثق تماماً</span></div>
      <p className="trust-hint visually-hidden">١ = لا أثق إطلاقاً، ٧ = أثق تماماً</p>
    </fieldset>
    {error ? <Notice kind="error">{errorCopy(error, 'تعذّر حفظ إجابتك. حاول مرة أخرى.')}</Notice> : null}
    <button className="button primary" type="submit" disabled={score === undefined || status === 'saving'}>
      {status === 'saving' ? 'جارٍ الحفظ…' : phase === 'before' ? 'اعرض الرسالة' : 'متابعة'}
    </button>
  </form>;
}
