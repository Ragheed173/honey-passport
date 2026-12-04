import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { beekeeperInput, portraitMaxBytes } from '@contract';
import { BeekeeperCard } from '../../components/BeekeeperCard';
import { Loading, Notice, Retry } from '../../components/Feedback';
import { ApiError, beekeeperApi, type Batch, type BeekeeperPayload, type BeekeeperProfile,
  type BeekeeperSelection, type PublicBeekeeper, type SelectBeekeeper } from '../../lib/api';
import { useResource } from '../../lib/use-resource';
import { failure, fileIdentity, readLocal, saveLocal, storageKey, WorkflowError } from './workflow';

export type BeekeeperReview = { selection: BeekeeperSelection; blocked: boolean };
const unsupported = 'اختر صورة JPEG أو PNG أو WebP بحجم حتى ٥ ميغابايت. إذا كانت HEIC على الآيفون، صدّرها بصيغة JPEG أو اختر لقطة شاشة PNG.';

function ProfileEditor({ producer, user, token, initial, onSaved, onCancel }: {
  producer: string; user: string; token: string; initial?: BeekeeperProfile;
  onSaved: (profile: BeekeeperProfile) => void; onCancel: () => void;
}) {
  const [id] = useState(() => initial?.id ?? crypto.randomUUID());
  const [fields, setFields] = useState<BeekeeperPayload>(() => ({
    display_name: initial?.display_name ?? '', story_ar: initial?.story_ar ?? '',
    locality_ar: initial?.locality_ar ?? null, is_demo: initial?.is_demo ?? false,
    portrait_id: initial?.portrait_id ?? null, expected_revision: initial?.revision ?? 0,
  }));
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState<BeekeeperPayload>();
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const parsed = beekeeperInput.safeParse(pending ?? fields);
    if (!parsed.success) { setError('أدخل اسم المربّي وقصة قصيرة حتى ٨٠٠ حرف، وراجع اسم المنطقة.'); return; }
    setBusy('جارٍ حفظ الملف…'); setError('');
    try {
      if (file && (file.size > portraitMaxBytes || !file.size)) throw new WorkflowError(unsupported);
      // Validate before creating the profile; don't leave an avoidable partial save for HEIC.
      const identity = file ? await fileIdentity(file, 'photo').catch(() => { throw new WorkflowError(unsupported); }) : undefined;
      setPending(parsed.data);
      let saved = await beekeeperApi.save(producer, id, token, parsed.data);
      const persisted = { ...parsed.data, expected_revision: saved.revision };
      setFields(persisted); setPending(undefined);
      if (file && identity) {
        setBusy('جارٍ رفع صورة المربّي…');
        const key = storageKey(user, 'beekeeper-portrait', id + '/' + identity.identity);
        const portraitId = readLocal<string>(key) ?? crypto.randomUUID();
        saveLocal(key, portraitId);
        await beekeeperApi.upload(id, portraitId, token, file, identity.mime);
        setBusy('جارٍ ربط الصورة بالملف…');
        const withPortrait = { ...persisted, portrait_id: portraitId };
        setPending(withPortrait);
        saved = await beekeeperApi.save(producer, id, token, withPortrait);
        setFields({ ...withPortrait, expected_revision: saved.revision }); setPending(undefined);
      }
      onSaved(saved);
    } catch (e) {
      if (e instanceof ApiError && e.status < 500) setPending(undefined);
      setError(e instanceof ApiError && [413,415].includes(e.status) ? unsupported : failure(e));
    } finally { setBusy(''); }
  }
  const locked = Boolean(busy || pending);
  return <form className="beekeeper-editor" onSubmit={submit}>
    <h3>{initial ? 'تعديل الملف القابل لإعادة الاستخدام' : 'إضافة مربّي'}</h3>
    <p className="small subtle">تعديل هذا الملف لا يغيّر بطاقات الدفعات المنشورة. راجع المعاينة ووافق على البطاقة لهذه المسودة بعد الحفظ.</p>
    {error && <Notice kind="error">{error}</Notice>}
    {busy && <p role="status" aria-live="polite">{busy}</p>}
    <fieldset disabled={locked}>
      <div className="field"><label htmlFor="beekeeper-name">اسم المربّي للعرض</label>
        <input id="beekeeper-name" required maxLength={100} value={fields.display_name}
          onChange={e => setFields({ ...fields, display_name: e.target.value })} /></div>
      <div className="field"><label htmlFor="beekeeper-story">قصة المربّي</label>
        <textarea id="beekeeper-story" required lang="ar" rows={5} maxLength={800} value={fields.story_ar}
          onChange={e => setFields({ ...fields, story_ar: e.target.value })} />
        <span className="small subtle">قصة قصيرة يكتبها المنتج، حتى ٨٠٠ حرف.</span></div>
      <div className="field"><label htmlFor="beekeeper-locality">البلدة أو المنطقة (اختياري)</label>
        <input id="beekeeper-locality" maxLength={120} value={fields.locality_ar ?? ''}
          onChange={e => setFields({ ...fields, locality_ar: e.target.value || null })} /></div>
      <div className="field"><label htmlFor="beekeeper-portrait">صورة المربّي (اختياري)</label>
        <input id="beekeeper-portrait" type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
          aria-describedby="beekeeper-photo-help" onChange={e => setFile(e.target.files?.[0])} />
        <p className="small subtle" id="beekeeper-photo-help">{unsupported} عند انقطاع الرفع، أعد المحاولة بنفس الملف.</p>
        {fields.portrait_id && <button className="button text-button" type="button" onClick={() => setFields({ ...fields, portrait_id: null })}>إزالة الصورة من الملف</button>}
      </div>
      <label className="beekeeper-consent"><input type="checkbox" checked={fields.is_demo}
        onChange={e => setFields({ ...fields, is_demo: e.target.checked })} />
        هذه شخصية خيالية للتجربة؛ سيظهر تنبيه واضح على القصة وأي صورة مرفقة.</label>
    </fieldset>
    <div className="producer-actions"><button className="button primary" type="submit" disabled={Boolean(busy)}>
      {busy || (pending ? 'إعادة محاولة حفظ الملف' : 'حفظ ملف المربّي')}</button>
      <button className="button secondary" type="button" disabled={Boolean(busy)} onClick={onCancel}>إلغاء تعديل الملف</button></div>
  </form>;
}

function CandidateCard({ profile, token }: { profile: BeekeeperProfile; token: string }) {
  const load = useCallback((signal: AbortSignal) => profile.portrait_id
    ? beekeeperApi.portrait(profile.id, profile.portrait_id, token, signal) : Promise.resolve(null),
  [profile.id, profile.portrait_id, token]);
  const photo = useResource(load);
  const portrait = photo.result.status === 'ready' ? photo.result.data : null;
  const card: PublicBeekeeper = { display_name: profile.display_name, story_ar: profile.story_ar,
    locality_ar: profile.locality_ar, is_demo: profile.is_demo, source: 'producer', ...(portrait ? { portrait } : {}) };
  return <>
    {profile.portrait_id && photo.result.status === 'loading' && <Loading text="جارٍ تحميل معاينة الصورة…" />}
    {profile.portrait_id && (photo.result.status === 'error' || (photo.result.status === 'ready' && !portrait)) &&
      <Retry text="تعذّر تحميل معاينة الصورة. أعد المحاولة قبل اعتماد البطاقة." retry={photo.retry} />}
    <BeekeeperCard card={card} preview refresh={photo.retry} />
  </>;
}

function BeekeeperWorkspace({ batch, user, token, profiles: initialProfiles, selected: initialSelection, locked, onReview, refresh }: {
  batch: Batch; user: string; token: string; profiles: BeekeeperProfile[]; selected: BeekeeperSelection;
  locked: boolean; onReview: (review: BeekeeperReview) => void; refresh: () => void;
}) {
  const [profiles, setProfiles] = useState(initialProfiles);
  const [selection, setSelection] = useState(initialSelection);
  const [candidate, setCandidate] = useState(initialSelection.state === 'none' ? '' : initialSelection.profile_id);
  const [editing, setEditing] = useState<BeekeeperProfile | 'new'>();
  const [changed, setChanged] = useState(false);
  const [consent, setConsent] = useState(false);
  const [pending, setPending] = useState<SelectBeekeeper>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [withdrawConfirm, setWithdrawConfirm] = useState(false);
  const profile = profiles.find(p => p.id === candidate);
  const blocked = Boolean(changed || editing || busy || pending);
  useEffect(() => { onReview({ selection, blocked }); }, [selection, blocked, onReview]);
  const disabled = locked || busy || Boolean(pending);
  async function approve() {
    if (disabled && !pending) return;
    if (!pending && profile && !consent) { setError('أكد موافقة المربّي قبل اعتماد البطاقة.'); return; }
    const body: SelectBeekeeper = pending ?? (profile ? { profile_id: profile.id, expected_revision: profile.revision,
      selection_id: crypto.randomUUID(), consent_confirmed: true } : { profile_id: null });
    setBusy(true); setError(''); setNotice(''); setPending(body);
    try {
      setSelection(await beekeeperApi.select(batch.id, token, body));
      setChanged(false); setConsent(false); setPending(undefined);
      setNotice(profile ? 'تم اعتماد البطاقة لهذه المسودة. ستظهر للزبائن عند نشر الدفعة.' : 'ستُنشر الدفعة بدون بطاقة مربّي.');
    } catch (e) {
      if (e instanceof ApiError && e.status < 500) setPending(undefined);
      setError(failure(e));
    } finally { setBusy(false); }
  }
  async function withdraw() {
    setBusy(true); setError('');
    try { setSelection(await beekeeperApi.withdraw(batch.id, token)); setWithdrawConfirm(false); }
    catch (e) { setError(failure(e)); } finally { setBusy(false); }
  }
  return <>
    {error && <Notice kind="error">{error}</Notice>}
    {notice && <Notice kind="success">{notice}</Notice>}
    {batch.status === 'draft' ? <>
      <p className="subtle">اختياري. اختر المربّي المسؤول عن هذه الدفعة، وراجع البطاقة قبل نشرها.</p>
      {editing ? <ProfileEditor key={editing === 'new' ? 'new' : editing.id} producer={batch.producer_id} user={user} token={token}
        initial={editing === 'new' ? undefined : editing} onCancel={() => setEditing(undefined)}
        onSaved={saved => {
          setProfiles(prev => [...prev.filter(p => p.id !== saved.id), saved]); setCandidate(saved.id);
          setEditing(undefined); setChanged(true); setConsent(false); setNotice('تم حفظ الملف. راجع البطاقة وأكد الموافقة لاعتمادها لهذه الدفعة.');
        }} /> : <>
        <div className="field"><label htmlFor="beekeeper-select">مربّي هذه الدفعة</label>
          <select id="beekeeper-select" value={candidate} disabled={disabled} onChange={e => {
            setCandidate(e.target.value); setChanged(true); setConsent(false); setNotice('');
          }}><option value="">بدون بطاقة مربّي</option>
            {profiles.map(p => <option key={p.id} value={p.id}>{p.display_name}{p.is_demo ? ' · تجريبي' : ''}</option>)}
          </select></div>
        <div className="producer-actions">
          <button className="button secondary" type="button" disabled={disabled} onClick={() => setEditing('new')}>إضافة مربّي جديد</button>
          {profile && <button className="button text-button" type="button" disabled={disabled} onClick={() => setEditing(profile)}>تعديل ملف المربّي</button>}
          <button className="button text-button" type="button" disabled={disabled} onClick={refresh}>تحديث ملفات المربّين</button>
        </div>
        {changed || selection.state === 'none' ? profile && <CandidateCard profile={profile} token={token} />
          : <><p className="small subtle">معاينة البطاقة المعتمدة لهذه الدفعة. تعديل الملف لاحقاً لا يغيّر هذه النسخة.</p>
            <BeekeeperCard card={selection.card} preview refresh={refresh} />
            {profile && profile.revision !== selection.profile_revision && <button className="button secondary" type="button" disabled={disabled}
              onClick={() => { setChanged(true); setConsent(false); }}>مراجعة نسخة الملف الأحدث</button>}</>}
        {(changed || pending) && <>
          {profile && <label className="beekeeper-consent"><input id="beekeeper-consent" type="checkbox" checked={consent} disabled={disabled}
            onChange={e => setConsent(e.target.checked)} />
            {profile.is_demo ? 'أؤكد أن الاسم والقصة وأي صورة تجريبية خيالية ومصرّح بعرضها؛ لا تمثّل شخصاً حقيقياً.'
              : 'أؤكد أن المربّي وافق على نشر اسمه وقصته وأي صورة مختارة في جواز هذه الدفعة.'}</label>}
          <button className="button primary" type="button" disabled={busy || locked || (!pending && Boolean(profile) && !consent)} onClick={() => void approve()}>
            {busy ? 'جارٍ اعتماد البطاقة…' : pending ? 'إعادة محاولة اعتماد البطاقة' : profile ? 'اعتماد مربّي هذه الدفعة' : 'اعتماد الدفعة بدون بطاقة'}</button>
          <p className="small subtle">تُحفظ الموافقة ووقتها وحساب الموظف بشكل خاص، ولا تظهر للزبائن.</p>
        </>}
      </>}
    </> : selection.state === 'none' ? <p className="subtle">لا توجد بطاقة مربّي منشورة لهذه الدفعة.</p>
      : selection.state === 'withdrawn' ? <Notice kind="success">تم سحب بطاقة المربّي. جواز العسل ما زال متاحاً. لا تُصدر روابط صور عامة جديدة؛ الرابط السابق قد يبقى صالحاً حتى دقيقتين.</Notice>
      : <>
        <BeekeeperCard card={selection.card} preview refresh={refresh} />
        {withdrawConfirm ? <div className="producer-confirm"><p>تأكيد سحب بطاقة المربّي من هذه الدفعة؟ سيبقى جواز العسل متاحاً. هذا السحب دائم لهذه الدفعة ولا يسحب بطاقاته من دفعات أخرى. روابط الصورة السابقة تنتهي خلال دقيقتين.</p>
          <div className="producer-actions"><button className="button secondary" type="button" disabled={busy} onClick={() => void withdraw()}>تأكيد سحب البطاقة</button>
            <button className="button text-button" type="button" disabled={busy} onClick={() => setWithdrawConfirm(false)}>إلغاء السحب</button></div></div>
          : <button className="button secondary" type="button" onClick={() => setWithdrawConfirm(true)}>سحب بطاقة المربّي من العرض العام</button>}
      </>}
  </>;
}

export function BeekeeperPanel({ batch, user, token, locked, onReview }: {
  batch: Batch; user: string; token: string; locked: boolean; onReview: (review: BeekeeperReview) => void;
}) {
  const load = useCallback(async (signal: AbortSignal) => {
    const [profiles, selected] = await Promise.all([beekeeperApi.list(batch.producer_id, token, signal), beekeeperApi.selection(batch.id, token, signal)]);
    return { profiles, selected };
  }, [batch.id, batch.producer_id, token]);
  const resource = useResource(load);
  useEffect(() => {
    if (resource.result.status !== 'ready') onReview({ selection: { state: 'none' }, blocked: true });
  }, [resource.result.status, onReview]);
  return <section className="card producer-card beekeeper-editor" aria-labelledby="beekeeper-editor-title">
    <h2 id="beekeeper-editor-title">مربّي الدفعة</h2>
    {resource.result.status === 'loading' && <Loading text="جارٍ تحميل ملف المربّي…" />}
    {resource.result.status === 'error' && <Retry text={failure(resource.result.error)} retry={resource.retry} />}
    {resource.result.status === 'ready' && <BeekeeperWorkspace {...resource.result.data} batch={batch} user={user} token={token}
      locked={locked} onReview={onReview} refresh={resource.retry} />}
  </section>;
}
