import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { sampleInput } from '@contract';
import { Notice } from '../../components/Feedback';
import { ApiError, api, errorCopy } from '../../lib/api';

type Fields = { full_name: string; contact_value: string };

export default function SampleForm({ exposureId, ready, refresh }: {
  exposureId: string; ready: boolean; refresh: () => void;
}) {
  const prefix = useId();
  const [channel, setChannel] = useState<'email' | 'phone'>('email');
  const [contact, setContact] = useState('');
  const [name, setName] = useState('');
  const [errors, setErrors] = useState<Partial<Fields>>({});
  const [message, setMessage] = useState('');
  const [stale, setStale] = useState(false);
  const [status, setStatus] = useState<'idle' | 'sending' | 'success'>('idle');
  const submission = useRef<{ fingerprint: string; id: string } | undefined>(undefined);
  const active = useRef<AbortController | null>(null);
  const success = useRef<HTMLDivElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const contactInput = useRef<HTMLInputElement>(null);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => { if (status === 'success') success.current?.focus(); }, [status]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || active.current) return;
    setMessage('');
    setStale(false);
    const normalized = channel === 'phone' ? contact.trim().replace(/[\s-]/g, '') : contact.trim();
    const data = { exposure_id: exposureId, full_name: name.trim(), contact_channel: channel, contact_value: normalized };
    const fingerprint = JSON.stringify(data);
    const request_id = submission.current?.fingerprint === fingerprint ? submission.current.id : crypto.randomUUID();
    const parsed = sampleInput.safeParse({ ...data, request_id });
    if (!parsed.success) {
      const next: Partial<Fields> = {};
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === 'full_name') next.full_name = 'أدخل الاسم الكامل.';
        if (issue.path[0] === 'contact_value') {
          next.contact_value = channel === 'phone' ? 'أدخل رقم هاتف دولياً يبدأ برمز البلد.' : 'أدخل بريداً إلكترونياً صالحاً.';
        }
      }
      setErrors(next);
      (next.full_name ? nameInput : contactInput).current?.focus();
      return;
    }
    setErrors({});
    submission.current = { fingerprint, id: request_id };
    const controller = new AbortController();
    active.current = controller;
    setStatus('sending');
    try {
      await api.sample(parsed.data, controller.signal);
      if (controller.signal.aborted) return;
      setName('');
      setContact('');
      submission.current = undefined;
      setStatus('success');
    } catch (error) {
      if (controller.signal.aborted) return;
      setStatus('idle');
      if (error instanceof ApiError && error.status === 409) {
        setStale(true);
        setMessage('قد يكون الطلب قد سُجّل بالفعل أو تغيّرت الرسالة. أعد المحاولة بنفس البيانات أولاً.');
      } else {
        setMessage(errorCopy(error, 'تعذّر إرسال الطلب. بياناتك ما زالت موجودة ويمكنك إعادة المحاولة.'));
      }
    } finally {
      if (active.current === controller) active.current = null;
    }
  }

  if (status === 'success') return <div tabIndex={-1} ref={success}>
    <Notice kind="success"><strong>تم إرسال طلب العيّنة</strong>سنتواصل معك بالطريقة التي اخترتها.</Notice>
  </div>;

  return <form className="sample-form" aria-busy={status === 'sending'} noValidate onSubmit={submit}>
    {message ? <Notice kind="error">{message}</Notice> : null}
    <fieldset disabled={status === 'sending'}>
      <div className="field">
        <label htmlFor={`${prefix}-name`}>الاسم الكامل</label>
        <input ref={nameInput} id={`${prefix}-name`} autoComplete="name" required maxLength={120}
          value={name} onChange={(event) => setName(event.target.value)}
          aria-invalid={errors.full_name ? true : undefined}
          aria-describedby={errors.full_name ? `${prefix}-name-error` : undefined} />
        {errors.full_name ? <p className="error-copy" id={`${prefix}-name-error`}>{errors.full_name}</p> : null}
      </div>
      <div className="form-grid">
        <div className="field">
          <label htmlFor={`${prefix}-channel`}>طريقة التواصل</label>
          <select id={`${prefix}-channel`} value={channel} onChange={(event) => {
            setChannel(event.target.value === 'phone' ? 'phone' : 'email');
            setContact('');
            setErrors((current) => ({ ...current, contact_value: undefined }));
          }}>
            <option value="email">البريد الإلكتروني</option><option value="phone">الهاتف</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${prefix}-contact`}>{channel === 'email' ? 'البريد الإلكتروني' : 'رقم الهاتف'}</label>
          <input id={`${prefix}-contact`} ref={contactInput} dir="ltr" type={channel === 'email' ? 'email' : 'tel'}
            autoComplete={channel === 'email' ? 'email' : 'tel'} placeholder={channel === 'email' ? 'name@example.com' : '+974 0000 0000'}
            value={contact} required maxLength={channel === 'email' ? 254 : 24}
            onChange={(event) => setContact(event.target.value)}
            aria-invalid={errors.contact_value ? true : undefined}
            aria-describedby={errors.contact_value ? `${prefix}-contact-error` : undefined} />
          {errors.contact_value ? <p className="error-copy" id={`${prefix}-contact-error`}>{errors.contact_value}</p> : null}
        </div>
      </div>
    </fieldset>
    <button className="button primary" type="submit" disabled={!ready || status === 'sending'}>
      {status === 'sending' ? 'جارٍ الإرسال…' : 'اطلب عيّنة'}
    </button>
    {stale ? <button className="button form-secondary" type="button" onClick={refresh}>تحديث الرسالة</button> : null}
  </form>;
}
