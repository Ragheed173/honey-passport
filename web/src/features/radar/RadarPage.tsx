import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Loading, Notice, Retry } from '../../components/Feedback';
import { Icon } from '../../components/Icon';
import { errorCopy, staffApi } from '../../lib/api';
import { numberText, rateText } from '../../lib/format';
import { useResource } from '../../lib/use-resource';
import { useStaffSession } from '../staff/session';
import {
  alertLevel, appendBlips, blipLifetimeMs, blipsFromDelta, demoBlip, repeatShare,
} from './radar-model';
import type { Blip, Totals } from './radar-model';
import './radar.css';

type Source = { mode: 'demo' } | { mode: 'live'; producer: string; token: string };

const pollMs = 3_000;
const demoMs = 2_400;

const alertCopy = {
  calm: ['check', 'registered', 'الوضع هادئ', 'كل ما رُصد حتى الآن أول تحقق من عبوات أصلية.'],
  watch: ['caution', 'caution', 'رُصد مسح مكرر', 'مُسح رمز أكثر من مرة. قد تكون العبوة نفسها، أو ملصقاً منسوخاً.'],
  alarm: ['caution', 'unknown', 'تحذير: رمز مُسح من قبل', 'قد يكون هذا الرمز منسوخاً على عبوة أخرى. تُنبَّه الجهة التي تمسحه الآن.'],
} as const;

function beep(kind: 'first' | 'repeat') {
  try {
    const context = new AudioContext();
    const tone = (frequency: number, start: number, length: number) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, context.currentTime + start);
      gain.gain.exponentialRampToValueAtTime(0.12, context.currentTime + start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + start + length);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(context.currentTime + start);
      oscillator.stop(context.currentTime + start + length + 0.02);
    };
    if (kind === 'first') { tone(660, 0, 0.14); tone(880, 0.12, 0.18); } else { tone(220, 0, 0.22); tone(196, 0.26, 0.3); }
    window.setTimeout(() => void context.close(), 900);
  } catch { /* Audio is optional. */ }
}

function Dial({ blips, now }: { blips: Blip[]; now: number }) {
  return <svg className="radar-dial" viewBox="-110 -110 220 220" aria-hidden="true" focusable="false">
    <defs>
      <radialGradient id="radar-fill"><stop offset="0" stopColor="#fff6df" /><stop offset="1" stopColor="#f1e5d4" /></radialGradient>
      <linearGradient id="radar-sweep" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#e4ae55" stopOpacity="0" /><stop offset="1" stopColor="#e4ae55" stopOpacity=".55" />
      </linearGradient>
    </defs>
    <circle r="100" className="dial-face" fill="url(#radar-fill)" />
    {[25, 50, 75, 100].map((radius) => <circle key={radius} r={radius} className="dial-ring" />)}
    <path d="M-100 0H100M0 -100V100" className="dial-axis" />
    <g className="dial-sweep"><path d="M0 0 L100 0 A100 100 0 0 0 70.7 -70.7 Z" fill="url(#radar-sweep)" /></g>
    <circle r="3.2" className="dial-core" />
    {blips.map((blip) => {
      const age = now - blip.at;
      if (age >= blipLifetimeMs) return null;
      const theta = (blip.angle - 90) * Math.PI / 180;
      return <g key={blip.id} className={`blip ${blip.kind}`}
        transform={`translate(${(Math.cos(theta) * blip.distance * 100).toFixed(2)} ${(Math.sin(theta) * blip.distance * 100).toFixed(2)})`}
        opacity={Math.max(0.15, 1 - age / blipLifetimeMs)}>
        <circle className="blip-pulse" r="4" /><circle className="blip-dot" r="3.4" />
      </g>;
    })}
  </svg>;
}

function Feed({ blips, demo }: { blips: Blip[]; demo: boolean }) {
  const time = new Intl.DateTimeFormat('ar-QA-u-nu-arab', { timeStyle: 'medium' });
  return <section className="card radar-feed" aria-labelledby="feed-heading">
    <div className="card-heading"><h2 id="feed-heading">آخر الأحداث</h2></div>
    {blips.length === 0 ? <p className="subtle" role="status">بانتظار أول مسح… امسح رمز QR على العبوة بهاتفك.</p> : null}
    <ol aria-live="polite" aria-relevant="additions">
      {blips.slice(0, 8).map((blip) => <li key={blip.id} className={blip.kind}>
        <Icon name={blip.kind === 'first' ? 'check' : 'caution'} />
        <span className="feed-text">
          <strong>{blip.kind === 'first' ? 'أول تحقق ✓' : 'تحذير: الرمز مُسح من قبل'}</strong>
          {demo && blip.place ? <span className="subtle small"> · {blip.place}</span> : null}
        </span>
        <time className="small subtle" dateTime={new Date(blip.at).toISOString()}>{time.format(blip.at)}</time>
      </li>)}
    </ol>
  </section>;
}

function RadarScreen({ source }: { source: Source }) {
  const demo = source.mode === 'demo';
  const [blips, setBlips] = useState<Blip[]>([]);
  const [totals, setTotals] = useState<Totals>({ first: 0, repeat: 0 });
  const [now, setNow] = useState(() => Date.now());
  const [failed, setFailed] = useState<unknown>();
  const [sound, setSound] = useState(false);
  const soundOn = useRef(sound);
  soundOn.current = sound;
  const nextId = useRef(1);
  const previous = useRef<Totals>({ first: 0, repeat: 0 });
  const startedAt = useRef(new Date().toISOString());
  const simulated = useRef(0);
  const token = source.mode === 'live' ? source.token : '';
  const producer = source.mode === 'live' ? source.producer : '';

  const push = useCallback((added: Blip[]) => {
    if (!added.length) return;
    nextId.current = Math.max(nextId.current, ...added.map((blip) => blip.id)) + 1;
    setBlips((current) => appendBlips(current, [...added]));
    if (soundOn.current) beep(added.some((blip) => blip.kind === 'repeat') ? 'repeat' : 'first');
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!demo) return;
    const timer = window.setInterval(() => {
      const blip = demoBlip(simulated.current, Date.now());
      simulated.current += 1;
      setTotals((current) => blip.kind === 'first'
        ? { ...current, first: current.first + 1 } : { ...current, repeat: current.repeat + 1 });
      push([blip]);
    }, demoMs);
    return () => window.clearInterval(timer);
  }, [demo, push]);

  useEffect(() => {
    if (demo) return;
    let stopped = false;
    let controller = new AbortController();
    const poll = async () => {
      controller.abort();
      controller = new AbortController();
      try {
        const reading = await staffApi.scans(producer, startedAt.current, token, controller.signal);
        if (stopped) return;
        const after = { first: reading.first_scans, repeat: reading.repeat_scans };
        push(blipsFromDelta(previous.current, after, nextId.current, Date.now()));
        previous.current = after;
        setTotals(after);
        setFailed(undefined);
      } catch (error) {
        if (!stopped && !controller.signal.aborted) setFailed(error);
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), pollMs);
    return () => { stopped = true; controller.abort(); window.clearInterval(timer); };
  }, [demo, producer, token, push]);

  const level = alertLevel(blips, now);
  const [icon, tone, title, description] = alertCopy[level];
  const share = repeatShare(totals);
  const total = totals.first + totals.repeat;

  return <>
    <div className="radar-toolbar">
      <button className="button secondary" type="button" aria-pressed={sound} onClick={() => {
        setSound(!sound);
        if (!sound) beep('first');
      }}>{sound ? 'إيقاف الصوت' : 'تفعيل الصوت'}</button>
      <button className="button secondary" type="button" onClick={() => {
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.querySelector('.radar-page')?.requestFullscreen?.();
      }}>ملء الشاشة</button>
      {demo ? <span className="pill demo-pill">محاكاة تجريبية، وليست مسحات حقيقية</span>
        : <span className="pill live-pill"><i aria-hidden="true" />مباشر · يتحدّث كل {numberText(pollMs / 1000)} ثوانٍ</span>}
    </div>
    {failed ? <Notice kind="error">{errorCopy(failed, 'انقطع الاتصال بالخادم. نعيد المحاولة تلقائياً.')}</Notice> : null}
    <div className={`status ${tone} radar-alert ${level}`} role="status">
      <Icon name={icon} /><div><h2>{title}</h2><p>{description}</p></div>
    </div>
    <div className="radar-layout">
      <section className="card radar-stage" aria-label="رادار المسح">
        <Dial blips={blips} now={now} />
        <p className="radar-legend small">
          <span><i className="swatch first" aria-hidden="true" />أول تحقق</span>
          <span><i className="swatch repeat" aria-hidden="true" />مسح مكرر</span>
        </p>
      </section>
      <div className="radar-side">
        <dl className="radar-tiles" aria-label="مؤشرات الجلسة">
          <div className="card"><dt><Icon name="check" />أول تحقق</dt><dd>{numberText(totals.first)}</dd></div>
          <div className="card"><dt><Icon name="caution" />مسح مكرر</dt><dd>{numberText(totals.repeat)}</dd></div>
          <div className="card"><dt><Icon name="qr" />الإجمالي</dt><dd>{numberText(total)}</dd></div>
          <div className="card"><dt><Icon name="chart" />نسبة المكرر</dt><dd>{rateText(share)}</dd></div>
        </dl>
        <Feed blips={blips} demo={demo} />
      </div>
    </div>
  </>;
}

function LiveSource({ token }: { token: string }) {
  const [selection, setSelection] = useState('');
  const load = useCallback((signal: AbortSignal) => staffApi.producers(token, signal), [token]);
  const { result, retry } = useResource(load);
  if (result.status === 'loading') return <Loading text="جارٍ تحضير الرادار…" />;
  if (result.status === 'error') return <Retry text={errorCopy(result.error, 'تعذّر الوصول إلى حسابات المنتجين.')} retry={retry} />;
  const producer = result.data.find((item) => item.id === selection) ?? result.data[0];
  if (!producer) return <div className="card empty"><h2>لا توجد صلاحية لعرض أي منتج</h2>
    <p className="subtle">اطلب من مسؤول المشروع إضافة حسابك، أو جرّب الوضع التجريبي.</p></div>;
  return <>
    {result.data.length > 1 ? <div className="field producer-pick"><label htmlFor="radar-producer">المنتج</label>
      <select id="radar-producer" value={producer.id} onChange={(event) => setSelection(event.target.value)}>
        {result.data.map((item) => <option key={item.id} value={item.id}>{item.name_ar}</option>)}
      </select></div> : null}
    <RadarScreen key={producer.id} source={{ mode: 'live', producer: producer.id, token }} />
  </>;
}

const demoOnly = import.meta.env.VITE_DEMO_ONLY === '1';

export default function RadarPage() {
  const [params, setParams] = useSearchParams();
  const state = useStaffSession();
  const demo = params.get('demo') === '1';
  const session = state.status === 'ready' ? state.session : null;
  return <section className="shell inner-page radar-page" aria-labelledby="radar-title">
    <div className="page-heading">
      <div><h1 className="display" id="radar-title">رادار التحقق الحي</h1>
        <p className="subtle">كل مسح لرمز QR يظهر هنا لحظة حدوثه، وأي رمز يُمسح أكثر من مرة يُرصد فوراً.</p></div>
      <div className="dashboard-actions">
        {demoOnly ? null : <>
          <button className="button secondary" type="button" aria-pressed={demo}
            onClick={() => setParams(demo ? {} : { demo: '1' })}>{demo ? 'العودة للبيانات الحقيقية' : 'الوضع التجريبي'}</button>
          <Link className="button secondary" to="/dashboard">لوحة التحكم</Link>
        </>}
      </div>
    </div>
    {demo ? <RadarScreen key="demo" source={{ mode: 'demo' }} />
      : state.status === 'loading' ? <Loading text="جارٍ استعادة جلسة الفريق…" />
      : session ? <LiveSource key={session.user.id} token={session.access_token} />
      : <div className="card empty"><h2>سجّل الدخول لعرض المسحات الحقيقية</h2>
        <p className="subtle">الرادار الحي يقرأ مسحات منتجك، ولذلك يحتاج حساب الفريق. يمكنك تجربة الشكل الكامل بدون حساب.</p>
        <div className="dashboard-actions">
          <Link className="button primary" to="/login">دخول الفريق</Link>
          <button className="button secondary" type="button" onClick={() => setParams({ demo: '1' })}>الوضع التجريبي</button>
        </div></div>}
  </section>;
}
