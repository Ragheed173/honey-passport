import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { EvidenceKind } from '@contract';
import { Loading, Notice, Retry } from '../../components/Feedback';
import { ApiError, producerApi, type Batch, type BatchPayload } from '../../lib/api';
import { useResource } from '../../lib/use-resource';
import { blank, failure, fieldsOf, fileIdentity, findBatch, payloadOf, readLocal, sameBatch, saveLocal, storageKey, WorkflowError, type Fields } from './workflow';
import type { BeekeeperReview } from './BeekeeperPanel';

const stateLabel = {draft:'مسودة', published:'منشورة', archived:'مؤرشفة'};
const label: Record<keyof Fields,string> = {
  batch_number:'رقم الدفعة', product_name_ar:'اسم المنتج', origin_ar:'المنشأ',
  harvested_on:'تاريخ الحصاد', packed_on:'تاريخ التعبئة', public_notes_ar:'ملاحظات الجواز',
};
const evidenceLabel = {photo:'صورة', lab_report:'تقرير فحص'};

export function BatchStatus({batch}: {batch:Batch}) {
  return <span className={'producer-badge ' + batch.status}>{stateLabel[batch.status]}</span>;
}

export function BatchEditor({batch, producer, user, token, onSaved}: {
  batch?: Batch; producer:string; user:string; token:string; onSaved:(batch:Batch)=>void;
}) {
  const local = storageKey(user, 'draft', batch?.id ?? producer);
  const pendingKey = local + '/create';
  const [fields,setFields] = useState<Fields>(()=>readLocal<Fields>(local) ?? (batch ? fieldsOf(batch) : blank));
  const [pending,setPending] = useState<BatchPayload|undefined>(()=>batch ? undefined : readLocal(pendingKey));
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [problems,setProblems] = useState<Partial<Record<keyof Fields,string>>>({});
  function change(field:keyof Fields,value:string) {
    const next = {...fields,[field]:value};
    setFields(next);
    setProblems({...problems,[field]:undefined});
    try { saveLocal(local,next); } catch (e) {setError(failure(e));}
  }
  async function submit(event:FormEvent) {
    event.preventDefault();
    if(busy) return;
    const valid = payloadOf(fields);
    if(!pending && !valid.success) {
      const invalid: typeof problems = {};
      for(const problem of valid.error.issues) {
        const field=problem.path[0] as keyof Fields;
        invalid[field] = field==='packed_on' && problem.code==='custom'
          ? 'تاريخ التعبئة لازم يكون بعد الحصاد أو بنفس اليوم.' : 'راجع قيمة الحقل.';
      }
      setProblems(invalid);
      setError('راجع الحقول المحددة.');
      return;
    }
    const payload = pending ?? (valid.success ? valid.data : undefined);
    if(!payload) return;
    setBusy(true); setError('');
    try {
      let saved:Batch|undefined;
      if(batch) saved=await producerApi.update(batch.id,token,payload);
      else {
        if(pending) saved=await findBatch(producer,token,payload.batch_number);
        if(!saved) {
          saveLocal(pendingKey,payload); setPending(payload);
          try { saved=await producerApi.create(producer,token,payload); }
          catch (error) {
            if(error instanceof ApiError && error.status<500 && error.status!==409) {
              if(error.status===400) saved=await findBatch(producer,token,payload.batch_number);
              if(!saved) {saveLocal(pendingKey,undefined);setPending(undefined);throw error;}
            } else {
              saved=await findBatch(producer,token,payload.batch_number);
              if(!saved) throw error;
            }
          }
        }
        if(!sameBatch(saved,payload)) {
          saveLocal(pendingKey,undefined);setPending(undefined);
          throw new WorkflowError('رقم الدفعة موجود ببيانات مختلفة. افتح الدفعة من القائمة أو اختر رقماً جديداً.');
        }
      }
      saveLocal(local,undefined);saveLocal(pendingKey,undefined);
      setFields(fieldsOf(saved));setPending(undefined);onSaved(saved);
    }catch(e){setError(failure(e));}
    finally{setBusy(false);}
  }
  return <form className="card producer-card" onSubmit={submit} noValidate>
    <h2>{batch ? 'بيانات المسودة' : 'إضافة دفعة'}</h2>
    {error && <Notice kind="error">{error}</Notice>}
    <fieldset className="producer-fields" disabled={busy || Boolean(pending)}>
      {(Object.keys(label) as (keyof Fields)[]).map(field=>{
        const date=field==='harvested_on'||field==='packed_on';
        const id='producer-'+field;
        return <div className="field" key={field}>
          <label htmlFor={id}>{label[field]}</label>
          {field==='public_notes_ar' ? <textarea id={id} value={fields[field]} rows={3} maxLength={1000}
            onChange={e=>change(field,e.target.value)}/> :
            <input id={id} value={fields[field]} type={date?'date':'text'}
              dir={date||field==='batch_number'?'ltr':undefined} required={!date} aria-invalid={Boolean(problems[field])}
              autoCapitalize={field==='batch_number'?'characters':undefined}
              maxLength={field==='batch_number'?64:field==='origin_ar'?200:120}
              onChange={e=>change(field,e.target.value)}/>}
          {problems[field] && <span className="error-copy">{problems[field]}</span>}
        </div>;
      })}
    </fieldset>
    {pending && <p role="status">طلب إنشاء معلّق. أعد المحاولة للتحقّق من رقم الدفعة.</p>}
    <button className="button primary" disabled={busy} type="submit">
      {busy?'جارٍ الحفظ…':pending?'التحقق من إنشاء المسودة':'حفظ المسودة'}
    </button>
  </form>;
}

export function EvidencePanel({batch,user,token,onPublished,beekeeper,onPublishLock}:{
  batch:Batch;user:string;token:string;onPublished:(batch:Batch)=>void;
  beekeeper:BeekeeperReview;onPublishLock:(locked:boolean)=>void;
}) {
  const load=useCallback((signal:AbortSignal)=>producerApi.attachments(batch.id,token,signal),[batch.id,token]);
  const files=useResource(load);
  const all=files.result.status==='ready'?files.result.data:[];
  const selectedKey=storageKey(user,'selection',batch.id);
  const publishKey=storageKey(user,'publish',batch.id);
  const [selected,setSelected]=useState<string[]>(()=>readLocal(selectedKey)??[]);
  type Publication = { ids:string[]; selectionId?:string|null };
  const [pending,setPending]=useState<Publication|undefined>(()=>{
    const old=readLocal<string[]|Publication>(publishKey);
    return Array.isArray(old)?{ids:old}:old;
  });
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [info,setInfo]=useState('');
  const [confirm,setConfirm]=useState(false);
  const [file,setFile]=useState<Partial<Record<EvidenceKind,File>>>({});
  const [uploadVersion,setUploadVersion]=useState({photo:0,lab_report:0});
  const locked=Boolean(busy || pending || confirm);
  const selectedRecords=all.filter(a=>selected.includes(a.id));
  useEffect(()=>{onPublishLock(Boolean(confirm||pending||busy));},[confirm,pending,busy,onPublishLock]);

  function selection(ids:string[]) {saveLocal(selectedKey,ids);setSelected(ids);}
  function toggle(id:string) {
    try {
      if(selected.includes(id)){selection(selected.filter(key=>key!==id));return;}
      const item=all.find(a=>a.id===id);
      if(selectedRecords.length>=12) throw new WorkflowError('يمكن نشر ١٢ مرفقاً كحد أقصى.');
      if(item?.kind==='lab_report'&&selectedRecords.some(a=>a.kind==='lab_report')) throw new WorkflowError('اختر تقرير فحص واحداً للنشر.');
      selection([...selected,id]);setError('');
    }catch(e){setError(failure(e));}
  }
  async function upload(kind:EvidenceKind) {
    const picked=file[kind];
    if(!picked||locked) return;
    setBusy('جارٍ رفع '+evidenceLabel[kind]+'…');setError('');setInfo('');
    try {
      const {mime,identity}=await fileIdentity(picked,kind);
      const key=storageKey(user,'upload',batch.id+'/'+identity);
      const attachmentId=readLocal<string>(key)??crypto.randomUUID();
      saveLocal(key,attachmentId);
      const uploaded=await producerApi.upload(batch.id,token,attachmentId,kind,picked,mime);
      if(selected.length<12 && !selected.includes(uploaded.id) &&
        (kind!=='lab_report'||!selectedRecords.some(a=>a.kind==='lab_report'))) selection([...selected,uploaded.id]);
      setFile(prev=>({...prev,[kind]:undefined}));
      setUploadVersion(prev=>({...prev,[kind]:prev[kind]+1}));
      setInfo('تم رفع الملف. راجع المرفقات المحددة للنشر.');
      files.retry();
    }catch(e){setError(failure(e));}
    finally{setBusy('');}
  }
  async function publish() {
    setConfirm(false);setBusy('جارٍ نشر الدفعة…');setError('');setInfo('');
    const publication=pending??{ids:selectedRecords.map(a=>a.id),
      selectionId:beekeeper.selection.state==='none'?null:beekeeper.selection.selection_id};
    try {
      const draft=readLocal<Fields>(storageKey(user,'draft',batch.id));
      if(!pending&&draft){
        const payload=payloadOf(draft);
        if(!payload.success||!sameBatch(batch,payload.data))
          throw new WorkflowError('احفظ تعديلات المسودة قبل النشر.');
      }
      if(!pending&&beekeeper.blocked) throw new WorkflowError('احفظ ملف المربّي واعتمد البطاقة أو اختر المتابعة بدون بطاقة قبل النشر.');
      saveLocal(publishKey,publication);setPending(publication);
      const published=await producerApi.publish(batch.id,token,publication.ids,publication.selectionId);
      saveLocal(publishKey,undefined);saveLocal(selectedKey,undefined);onPublished(published);
    }catch(e){
      if(e instanceof ApiError && [400,403,409].includes(e.status)) {
        saveLocal(publishKey,undefined);setPending(undefined);
      }
      setError(failure(e));
    }finally{setBusy('');}
  }
  return <section className="card producer-card">
    <h2>المرفقات والنشر</h2>
    {error && <Notice kind="error">{error}</Notice>}
    {info && <Notice kind="success">{info}</Notice>}
    {busy && <p role="status">{busy}</p>}
    {files.result.status==='loading' && <Loading text="جارٍ تحميل المرفقات…"/>}
    {files.result.status==='error' && <Retry text={failure(files.result.error)} retry={files.retry}/>}
    {batch.status==='draft' && <div className="producer-fields">
      {(['photo','lab_report'] as const).map(kind=><div className="field" key={kind}>
        <label htmlFor={'pick-'+kind}>{kind==='photo'?'صورة الدفعة':'تقرير الفحص PDF'}</label>
        <input key={uploadVersion[kind]} id={'pick-'+kind} type="file" disabled={locked}
          accept={kind==='photo'?'image/jpeg,image/png,image/webp':'application/pdf,.pdf'}
          onChange={e=>setFile(prev=>({...prev,[kind]:e.target.files?.[0]}))}/>
        <button className="button secondary" type="button" disabled={locked||!file[kind]}
          onClick={()=>void upload(kind)}>{kind==='photo'?'رفع الصورة':'رفع التقرير'}</button>
      </div>)}
    </div>}
    {all.length>0 && <ul className="producer-evidence">
      {all.map(a=><li key={a.id}><label>
        {batch.status==='draft' && <input type="checkbox" checked={selected.includes(a.id)} disabled={locked} onChange={()=>toggle(a.id)}/>}
        {evidenceLabel[a.kind]} · <bdi dir="ltr">{a.id.slice(0,8)}</bdi>
        {batch.status!=='draft' && (a.published_at?' · منشور':' · غير منشور')}
      </label></li>)}
    </ul>}
    {batch.status==='draft' && <>
      <p className="small subtle">حدد الملفات اللي بدك تظهرها في جواز العسل. إذا انقطع الرفع، اختَر نفس الملف وأعد المحاولة.</p>
      {confirm ? <div className="producer-confirm">
        <p>تأكيد نشر الدفعة مع {selectedRecords.length} مرفق؟ بعد النشر تُقفل بيانات المسودة.</p>
        <p>{beekeeper.selection.state==='none'?'ستُنشر الدفعة بدون بطاقة مربّي.':
          `سيكون اسم «${beekeeper.selection.card.display_name}» وقصته وأي صورة مختارة متاحة للعامة في جواز هذه الدفعة.`}</p>
        <div className="producer-actions"><button type="button" className="button primary" onClick={()=>void publish()}>تأكيد النشر</button>
          <button type="button" className="button secondary" onClick={()=>setConfirm(false)}>إلغاء</button></div>
      </div> : <button type="button" className="button primary" disabled={Boolean(busy)||(!pending&&(files.result.status!=='ready'||beekeeper.blocked))}
        onClick={()=>pending?void publish():setConfirm(true)}>{pending?'إعادة محاولة النشر':'نشر الدفعة'}</button>}
      {beekeeper.blocked&&!pending&&<p className="small subtle">أكمل مراجعة مربّي الدفعة قبل النشر، أو اعتمد الدفعة بدون بطاقة.</p>}
    </>}
  </section>;
}
