import { useCallback, useState } from 'react';
import { Link, Navigate } from 'react-router';
import type { Session } from '@supabase/supabase-js';
import { Loading, Notice, Retry } from '../../components/Feedback';
import { producerApi, staffApi, type Batch, type BatchCursor } from '../../lib/api';
import { useResource } from '../../lib/use-resource';
import { useStaffSession, signOut } from '../staff/session';
import { BatchEditor, BatchStatus, EvidencePanel } from './BatchPanel';
import { LabelsPanel } from './LabelsPanel';
import { failure } from './workflow';
import { BeekeeperPanel, type BeekeeperReview } from './BeekeeperPanel';
import './producer.css';

type Screen = { mode:'list'|'create' } | { mode:'batch';batch:Batch };
function BatchWorkflows({batch,user,token,onPublished}:{batch:Batch;user:string;token:string;onPublished:(batch:Batch)=>void}) {
  const [beekeeper,setBeekeeper]=useState<BeekeeperReview>({selection:{state:'none'},blocked:true});
  const [publishing,setPublishing]=useState(false);
  return <>
    <BeekeeperPanel batch={batch} user={user} token={token} locked={publishing} onReview={setBeekeeper}/>
    <EvidencePanel batch={batch} user={user} token={token} onPublished={onPublished}
      beekeeper={beekeeper} onPublishLock={setPublishing}/>
    {batch.status==='published'&&<LabelsPanel batch={batch} user={user} token={token}/>}
  </>;
}
function ProducerBatches({producer,session}:{producer:string;session:Session}) {
  const token=session.access_token, user=session.user.id;
  const [screen,setScreen]=useState<Screen>({mode:'list'});
  const [more,setMore]=useState<Batch[]>([]);
  const [cursor,setCursor]=useState<BatchCursor|null|undefined>();
  const [loadingMore,setLoadingMore]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const load=useCallback((signal:AbortSignal)=>producerApi.batches(producer,token,undefined,signal),[producer,token]);
  const list=useResource(load);
  const page=list.result.status==='ready'?list.result.data:undefined;
  const next=cursor===undefined?page?.next_cursor:cursor;
  const items=[...(page?.items??[]),...more].filter((b,i,rows)=>rows.findIndex(row=>row.id===b.id)===i);
  function refresh() {setMore([]);setCursor(undefined);list.retry();}
  function back() {setScreen({mode:'list'});setNotice('');setError('');refresh();}
  function saved(batch:Batch,message:string) {setScreen({mode:'batch',batch});setNotice(message);refresh();}
  async function loadMore() {
    if(!next||loadingMore)return;
    setLoadingMore(true);setError('');
    try{const page=await producerApi.batches(producer,token,next);setMore(prev=>[...prev,...page.items]);setCursor(page.next_cursor);}
    catch(e){setError(failure(e));}finally{setLoadingMore(false);}
  }

  if(screen.mode==='create')return <>
    <button className="button secondary" type="button" onClick={back}>العودة إلى الدفعات</button>
    <BatchEditor producer={producer} user={user} token={token} onSaved={b=>saved(b,'تم حفظ المسودة. يمكنك رفع المرفقات الآن.')}/>
  </>;
  if(screen.mode==='batch'){
    const {batch}=screen;
    return <>
      <button className="button secondary" type="button" onClick={back}>العودة إلى الدفعات</button>
      {notice&&<Notice kind="success">{notice}</Notice>}
      <section className="card producer-card">
        <BatchStatus batch={batch}/>
        <h2>{batch.product_name_ar}</h2>
        <dl className="producer-details">
          <div><dt>رقم الدفعة</dt><dd><bdi>{batch.batch_number}</bdi></dd></div>
          <div><dt>المنشأ</dt><dd>{batch.origin_ar}</dd></div>
          <div><dt>تاريخ الحصاد</dt><dd><bdi>{batch.harvested_on??'—'}</bdi></dd></div>
          <div><dt>تاريخ التعبئة</dt><dd><bdi>{batch.packed_on??'—'}</bdi></dd></div>
        </dl>
        {batch.public_notes_ar&&<p>{batch.public_notes_ar}</p>}
      </section>
      {batch.status==='draft'&&<BatchEditor key={batch.id} batch={batch} producer={producer} user={user} token={token}
        onSaved={b=>saved(b,'تم تحديث المسودة.')}/>}
      <BatchWorkflows key={batch.id+batch.status} batch={batch} user={user} token={token}
        onPublished={b=>saved(b,'تم نشر الدفعة. يمكنك إصدار ملصقات العبوات.')}/>
    </>;
  }
  return <>
    <div className="producer-actions"><button className="button primary" type="button"
      onClick={()=>setScreen({mode:'create'})}>إضافة دفعة</button>
      <button className="button secondary" type="button" onClick={refresh}>تحديث الدفعات</button></div>
    {error&&<Notice kind="error">{error}</Notice>}
    {list.result.status==='loading'&&<Loading text="جارٍ تحميل الدفعات…"/>}
    {list.result.status==='error'&&<Retry text={failure(list.result.error)} retry={refresh}/>}
    {page&&!items.length&&<p className="card">ما في دفعات بعد. ابدأ بإضافة دفعة.</p>}
    <div className="producer-batches">
      {items.map(batch=><article className="card producer-card" key={batch.id}>
        <BatchStatus batch={batch}/>
        <h2>{batch.product_name_ar}</h2>
        <p><bdi>{batch.batch_number}</bdi> · {batch.origin_ar}</p>
        <button className="button secondary" type="button" onClick={()=>setScreen({mode:'batch',batch})}
          aria-label={'فتح الدفعة '+batch.batch_number}>فتح الدفعة</button>
      </article>)}
    </div>
    {next&&<button className="button secondary" type="button" onClick={()=>void loadMore()} disabled={loadingMore}>
      {loadingMore?'جارٍ التحميل…':'عرض المزيد'}</button>}
  </>;
}

function ProducerWorkspace({session}:{session:Session}) {
  const token=session.access_token;
  const load=useCallback((signal:AbortSignal)=>staffApi.producers(token,signal),[token]);
  const directory=useResource(load);
  const [selected,setSelected]=useState('');
  const [error,setError]=useState('');
  const [loggingOut,setLoggingOut]=useState(false);
  const producers=directory.result.status==='ready'?directory.result.data:[];
  const producer=producers.find(p=>p.id===selected)??producers[0];
  async function logout() {
    setLoggingOut(true);setError('');
    try{await signOut();}catch(e){setError(failure(e));}finally{setLoggingOut(false);}
  }
  return <section className="shell inner-page producer-workspace" aria-labelledby="producer-title">
    <header className="producer-header">
      <div><p className="eyebrow">نبع الصفا للعسل الطبيعي</p><h1 className="display section-title" id="producer-title">بوابة المنتج</h1>
        <p className="subtle">إدارة الدفعات وتقارير الفحص وملصقات العبوات.</p></div>
      <div className="producer-actions">
        <Link className="button secondary" to="/dashboard">الإحصاءات</Link>
        <button className="button secondary" type="button" disabled={loggingOut} onClick={()=>void logout()}>تسجيل الخروج</button>
      </div>
    </header>
    {error&&<Notice kind="error">{error}</Notice>}
    {directory.result.status==='loading'&&<Loading/>}
    {directory.result.status==='error'&&<Retry text={failure(directory.result.error)} retry={directory.retry}/>}
    {directory.result.status==='ready'&&!producers.length&&<p className="card">ما في مناحل مرتبطة بحسابك.</p>}
    {producers.length>1&&<div className="field"><label htmlFor="honey-producer">المنحلة</label>
      <select id="honey-producer" value={producer?.id} onChange={e=>setSelected(e.target.value)}>
        {producers.map(p=><option key={p.id} value={p.id}>{p.name_ar}</option>)}
      </select></div>}
    {producer&&<><p className="producer-name">{producer.name_ar}</p>
      <ProducerBatches key={producer.id} producer={producer.id} session={session}/></>}
  </section>;
}

export default function ProducerPage(){
  const auth=useStaffSession();
  if(auth.status==='loading')return <div className="narrow inner-page"><Loading text="جارٍ استعادة جلسة الفريق…"/></div>;
  if(auth.status==='unconfigured')return <div className="narrow inner-page"><Notice kind="error">لم تُهيّأ خدمة تسجيل الدخول في هذه البيئة.</Notice></div>;
  if(!auth.session)return <Navigate replace to="/login?next=producer"/>;
  return <ProducerWorkspace key={auth.session.user.id} session={auth.session}/>;
}
