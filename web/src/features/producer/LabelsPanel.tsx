import { useEffect, useRef, useState } from 'react';
import { Notice } from '../../components/Feedback';
import { ApiError, producerApi, type Batch, type IssuedCodes } from '../../lib/api';
import { labelQr, makeLabels } from './labels';
import { failure, readLocal, saveLocal, storageKey, WorkflowError } from './workflow';

type Issuance = { id:string; quantity:number; created:string };
type Ledger = { pending?:{ id:string;quantity:number }; history:Issuance[] };
const normalized = (value:string)=>value.replace(/[٠-٩۰-۹]/g,d=>String(d.charCodeAt(0)%16));

export function LabelsPanel({batch,user,token}:{batch:Batch;user:string;token:string}) {
  const key=storageKey(user,'qr',batch.id);
  const [ledger,setLedger]=useState<Ledger>(()=>readLocal(key)??{history:[]});
  const [quantity,setQuantity]=useState(()=>String(ledger.pending?.quantity??24));
  const [group,setGroup]=useState<IssuedCodes>();
  const [index,setIndex]=useState(0);
  const [image,setImage]=useState('');
  const [file,setFile]=useState<string>();
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const running=useRef(false);
  const item=group?.packages[index];
  const passportUrl=item?.passport_url;

  useEffect(()=>{
    let attached=true;
    if(passportUrl) void labelQr(passportUrl).then(url=>{if(attached)setImage(url);})
      .catch(()=>{if(attached)setError('تعذّر عرض معاينة الرمز.');});
    return ()=>{attached=false;};
  },[passportUrl]);

  useEffect(()=>()=>{if(file) URL.revokeObjectURL(file);},[file]);

  async function run(label:string,fn:()=>Promise<void>) {
    if(running.current)return;
    running.current=true;setBusy(label);setError('');
    try{await fn();}catch(e){setError(failure(e));}
    finally{running.current=false;setBusy('');}
  }
  function show(result:IssuedCodes) {setGroup(result);setIndex(0);setImage('');setFile(undefined);}
  function issue() {
    void run('جارٍ إصدار الأكواد…',async()=>{
      const raw=normalized(quantity.trim());
      const count=Number(raw);
      if(!ledger.pending&&(!/^\d{1,3}$/.test(raw)||count<1||count>500)) throw new WorkflowError('أدخل عدداً من ١ إلى ٥٠٠.');
      const operation=ledger.pending??{id:crypto.randomUUID(),quantity:count};
      const pending={...ledger,pending:operation};
      saveLocal(key,pending);setLedger(pending);
      let result;
      try{result=await producerApi.issue(batch.id,token,operation.id,operation.quantity);}
      catch(e){
        if(e instanceof ApiError&&[400,403,409].includes(e.status)){saveLocal(key, {history:ledger.history});setLedger({history:ledger.history});}
        throw e;
      }
      const entry={id:result.issuance_id,quantity:result.packages.length,created:new Date().toISOString()};
      const next={history:[entry,...ledger.history.filter(v=>v.id!==entry.id)]};
      saveLocal(key,next);setLedger(next);show(result);
    });
  }
  return <section className="card producer-card">
    <h2>أكواد QR وملصقات الطباعة</h2>
    {error&&<Notice kind="error">{error}</Notice>}
    {busy&&<p role="status">{busy}</p>}
    <div className="field">
      <label htmlFor="label-quantity">عدد العبوات من ١ إلى ٥٠٠</label>
      <input id="label-quantity" inputMode="numeric" dir="ltr" value={quantity} maxLength={3}
        disabled={Boolean(busy||ledger.pending)} onChange={e=>setQuantity(e.target.value)}/>
    </div>
    <button className="button primary" type="button" disabled={Boolean(busy)} onClick={issue}>
      {ledger.pending?'إعادة محاولة الإصدار':'إصدار أكواد QR'}
    </button>
    {item&&group&&<section className="producer-labels" aria-label="معاينة الملصق">
      <h3>معاينة الملصق</h3>
      {image&&<img src={image} className="producer-qr" width={224} height={224} alt={'رمز QR للعبوة '+item.package_number}/>}
      <p>عبوة {index+1} من {group.packages.length}</p>
      <div className="producer-actions">
        <button className="button secondary" type="button" disabled={index===0||Boolean(busy)} onClick={()=>{setImage('');setIndex(index-1);}}>السابق</button>
        <button className="button secondary" type="button" disabled={index===group.packages.length-1||Boolean(busy)} onClick={()=>{setImage('');setIndex(index+1);}}>التالي</button>
        <a className="button secondary" href={item.passport_url} target="_blank" rel="noopener noreferrer">فتح الجواز</a>
      </div>
      {file?<div className="producer-actions">
        <a className="button primary" href={file} download="honey-labels.pdf">تحميل PDF</a>
        <a className="button secondary" href={file} target="_blank" rel="noopener noreferrer">فتح PDF للطباعة أو المشاركة</a>
      </div>:<button type="button" className="button primary" disabled={Boolean(busy)}
        onClick={()=>void run('جارٍ تجهيز ملف PDF…',async()=>setFile(URL.createObjectURL(await makeLabels(batch.batch_number,group))))}>
        تجهيز PDF للطباعة
      </button>}
      <p className="small subtle">صفحات A4. على الآيفون افتح الملف واضغط مشاركة ثم طباعة أو حفظ في الملفات.</p>
    </section>}
    {ledger.history.length>0&&<>
      <h3>مجموعات صادرة من هذا المتصفح</h3>
      <ul className="producer-evidence">{ledger.history.map(entry=><li key={entry.id}>
        <span>{entry.quantity} ملصق · {new Date(entry.created).toLocaleString('ar',{dateStyle:'short',timeStyle:'short'})} · <bdi>{entry.id.slice(0,6)}</bdi></span>
        <button className="button secondary" type="button" disabled={Boolean(busy)}
          onClick={()=>void run('جارٍ تحميل المجموعة…',async()=>show(await producerApi.export(entry.id,token)))}>فتح المجموعة مجدداً</button>
      </li>)}</ul>
    </>}
  </section>;
}
