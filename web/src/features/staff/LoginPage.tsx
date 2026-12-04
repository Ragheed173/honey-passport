import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { BrandPhoto } from '../../components/BrandPhoto';
import { Loading, Notice } from '../../components/Feedback';
import { signIn, useStaffSession } from './session';

export default function LoginPage() {
  const state = useStaffSession();
  const [params] = useSearchParams();
  const producer = params.get('next') === 'producer';
  const [errors, setErrors] = useState({ email: '', password: '' });
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const email = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const address = email.current;
    const secret = password.current;
    if (busy || !address || !secret) return;
    const validation = { email: address.validity.valid ? '' : 'أدخل بريداً إلكترونياً صالحاً.',
      password: secret.value ? '' : 'أدخل كلمة المرور.' };
    setErrors(validation);
    setFailure('');
    if (validation.email || validation.password) {
      (validation.email ? address : secret).focus();
      return;
    }
    setBusy(true);
    try {
      await signIn(address.value.trim(), secret.value);
      secret.value = '';
    } catch (error) {
      const status = error && typeof error === 'object' && 'status' in error ? error.status : 0;
      setFailure(status === 429 ? 'كثرت المحاولات. أعد المحاولة بعد قليل.' : status === 400 || status === 401
        ? 'تعذّر تسجيل الدخول. تأكّد من البريد الإلكتروني وكلمة المرور.'
        : 'تعذّر الاتصال بخدمة تسجيل الدخول. حاول مرة أخرى.');
    } finally {
      setBusy(false);
    }
  }

  if (state.status === 'ready' && state.session) return <Navigate to={producer ? '/producer' : '/dashboard'} replace />;
  return <div className="narrow inner-page">
    <section className="auth-layout" aria-labelledby="login-title">
      <div className="card auth-content">
        <form className="auth-form" noValidate aria-busy={busy} onSubmit={submit}>
          <p className="eyebrow">مساحة الفريق</p>
          <h1 className="display" id="login-title">تسجيل الدخول</h1>
          <p className="subtle">{producer ? 'ادخل إلى بوابة المنتج لإدارة الدفعات والملصقات.' : 'ادخل إلى مؤشرات جواز العسل وتجربة الرسائل.'}</p>
          {state.status === 'loading' ? <Loading text="جارٍ استعادة جلسة الفريق…" /> : null}
          {state.status === 'unconfigured' ? <Notice kind="error">لم تُهيّأ خدمة تسجيل الدخول في هذه البيئة.</Notice> : null}
          {failure ? <Notice kind="error">{failure}</Notice> : null}
          <fieldset disabled={busy || state.status !== 'ready'}>
            <div className="field"><label htmlFor="staff-email">البريد الإلكتروني</label>
              <input ref={email} id="staff-email" type="email" required dir="ltr" autoComplete="username" maxLength={254}
                aria-invalid={errors.email ? true : undefined} aria-describedby={errors.email ? 'staff-email-error' : undefined} />
              {errors.email ? <p id="staff-email-error" className="error-copy">{errors.email}</p> : null}
            </div>
            <div className="field"><label htmlFor="staff-password">كلمة المرور</label>
              <input ref={password} id="staff-password" type="password" required dir="ltr" autoComplete="current-password"
                aria-invalid={errors.password ? true : undefined} aria-describedby={errors.password ? 'staff-password-error' : undefined} />
              {errors.password ? <p id="staff-password-error" className="error-copy">{errors.password}</p> : null}
            </div>
            <button type="submit" className="button primary">{busy ? 'جارٍ تسجيل الدخول…' : 'تسجيل الدخول'}</button>
          </fieldset>
        </form>
      </div>
      <div className="auth-visual"><BrandPhoto /></div>
    </section>
  </div>;
}
