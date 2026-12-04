const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {test,before,after}=require('node:test');
const {fixtures}=require('./helpers/beekeepers.cjs');
let f;
before(async()=>{f=await fixtures();});
after(async()=>{if(f)await f.cleanup();});

test('private snapshots, immutable portraits, consent, producer isolation and compatible publication',async()=>{
  const {api,owner,marketer,outsider,producer,pool}=f;
  const batch=await f.draft(), p=await f.profile();
  const code=(await f.issue(batch)).packages[0].code;
  const path=`/staff/producers/${producer}/beekeepers`;
  await api(path,{expected:401});
  await api(path,{token:marketer.token,expected:403});
  await api(path,{token:outsider.token,expected:403});
  const input={display_name:p.display_name,story_ar:p.story_ar,locality_ar:p.locality_ar,is_demo:true,portrait_id:null,expected_revision:p.revision};
  for(const token of [marketer.token,outsider.token])
    await api(path+'/'+p.id,{token,method:'PUT',body:input,expected:403});
  assert.equal((await f.profile({},p.id,0)).revision,1,'lost creation response safely replays');
  const portraitId=randomUUID(), portraitPath=`/staff/beekeepers/${p.id}/portraits/${portraitId}`;
  for(const token of [marketer.token,outsider.token]) {
    await api(portraitPath,{token,method:'PUT',type:'image/png',body:f.png,expected:403});
    await api(portraitPath,{token,expected:403});
  }
  await api(portraitPath,{token:owner.token,method:'PUT',type:'image/heic',body:f.png,expected:415});
  await api(portraitPath,{token:owner.token,method:'PUT',type:'image/png',body:Buffer.from('bad'),expected:415});
  await api(portraitPath,{token:owner.token,method:'PUT',type:'image/png',body:Buffer.alloc(5242881),expected:413});
  for(let i=0;i<2;i++) await api(portraitPath,{token:owner.token,method:'PUT',type:'image/png',body:f.png});
  await api(portraitPath,{token:owner.token,method:'PUT',type:'image/png',body:Buffer.concat([f.png,Buffer.from('changed')]),expected:409});
  const ready=await f.profile({portrait_id:portraitId},p.id,p.revision);
  const objectPath=`portraits/${portraitId}.png`;
  const anonymous=await fetch(f.gateway+'/storage/v1/object/honey-portraits/'+objectPath,{headers:{apikey:f.anon}});
  assert.ok(!anonymous.ok,'draft portrait has no anonymous Storage access');
  const publicly=await fetch(f.gateway+'/storage/v1/object/public/honey-portraits/'+objectPath);
  assert.ok(!publicly.ok,'private bucket never serves public object URL');
  const selectionPath=`/staff/batches/${batch.id}/beekeeper`;
  const selectionInput={profile_id:p.id,expected_revision:ready.revision,selection_id:randomUUID(),consent_confirmed:true};
  await api(selectionPath,{method:'PUT',token:owner.token,body:{...selectionInput,consent_confirmed:false},expected:400});
  for(const token of [marketer.token,outsider.token]) {
    await api(selectionPath,{token,expected:403});
    await api(selectionPath,{token,method:'PUT',body:selectionInput,expected:403});
    await api(selectionPath+'/withdraw',{token,method:'POST',expected:403});
  }
  const foreign=await f.draft(f.other,outsider.token);
  await api(`/staff/batches/${foreign.id}/beekeeper`,{token:outsider.token,method:'PUT',body:selectionInput,expected:403});
  const selected=await api(selectionPath,{token:owner.token,method:'PUT',body:selectionInput});
  const replay=await api(selectionPath,{token:owner.token,method:'PUT',body:selectionInput});
  assert.equal(replay.selection_id,selected.selection_id);
  assert.deepEqual(await f.lookup(code),{status:'unknown'});
  const consent=await pool.query('select confirmed_by,confirmed_at from honey.beekeeper_consents where id=$1',[selected.selection_id]);
  assert.equal(consent.rows[0].confirmed_by,owner.id);assert.ok(consent.rows[0].confirmed_at);
  // Same-producer constraints hold even for a privileged writer bypassing the API/RLS.
  await assert.rejects(pool.query('insert into honey.batch_beekeepers(batch_id,producer_id,consent_id) values($1,$2,$3)',
    [foreign.id,f.other,selected.selection_id]),{code:'23503'});
  const client=await pool.connect();
  try {
    for(const user of [outsider,marketer]) {
      await client.query('begin'); await client.query('set local role authenticated');
      await client.query("select set_config('request.jwt.claim.sub',$1,true)",[user.id]);
      for(const table of ['beekeeper_profiles','beekeeper_portraits','beekeeper_consents','batch_beekeepers']) {
        assert.equal((await client.query(`select * from honey.${table} where producer_id=$1`,[producer])).rows.length,0);
      }
      await client.query('rollback');
    }
    await client.query('begin');await client.query('set local role anon');
    await assert.rejects(client.query('select * from honey.beekeeper_profiles'),{code:'42501'});
    await client.query('rollback');
  } finally {client.release();}
  await api(`/staff/batches/${batch.id}/publish`,{method:'POST',token:owner.token,body:{attachment_ids:[],beekeeper_selection_id:null},expected:409});
  assert.deepEqual(await f.lookup(code),{status:'unknown'},'failed reviewed publication remains wholly private');
  await f.publish(batch,selected);
  const publicCard=(await f.lookup(code)).beekeeper;
  assert.deepEqual(Object.keys(publicCard).sort(),['display_name','is_demo','locality_ar','portrait','source','story_ar']);
  assert.equal(publicCard.portrait.expires_in,120);
  assert.ok((await fetch(publicCard.portrait.url)).ok);
  assert.equal((await pool.query('select count(*)::int n from honey.scan_events s join honey.package_codes c on c.id=s.package_code_id where c.batch_id=$1',[batch.id])).rows[0].n,0);
  const next=await f.profile({story_ar:'قصة خيالية معدّلة للدفعات القادمة.',portrait_id:null},p.id,ready.revision);
  assert.equal((await f.lookup(code)).beekeeper.story_ar,ready.story_ar);
  assert.ok((await f.lookup(code)).beekeeper.portrait,'old portrait remains part of the snapshot');
  await api(selectionPath,{token:owner.token,method:'PUT',body:{profile_id:null},expected:409});
  const batch2=await f.draft(), code2=(await f.issue(batch2)).packages[0].code;
  await f.select(batch2,next);await f.publish(batch2); // original Android publication contract
  assert.equal((await f.lookup(code2)).beekeeper.story_ar,next.story_ar);
  assert.equal((await f.lookup(code2)).beekeeper.portrait,undefined);
  const batch3=await f.draft(),code3=(await f.issue(batch3)).packages[0].code;
  await f.publish(batch3,{state:'none'});assert.equal((await f.lookup(code3)).beekeeper,undefined);
  await api(selectionPath+'/withdraw',{token:owner.token,method:'POST'});
  await api(selectionPath+'/withdraw',{token:owner.token,method:'POST'});
  const withdrawn=await f.lookup(code);assert.equal(withdrawn.status,'registered');assert.equal(withdrawn.beekeeper,undefined);
  assert.ok((await f.lookup(code2)).beekeeper,'withdrawal affects only the selected batch');
  const scanId=randomUUID();
  assert.equal((await api('/passports/scans',{method:'POST',body:{code,scan_id:scanId}})).status,'registered');
  assert.equal((await api('/passports/scans',{method:'POST',body:{code,scan_id:scanId}})).status,'registered');
  assert.equal((await api('/passports/scans',{method:'POST',body:{code,scan_id:randomUUID()}})).status,'previously_scanned');
  // The exact previously issued token must expire; wait is optional for quick local iterations.
  if(process.env.HONEY_TEST_EXPIRY==='1') {
    const token=new URL(publicCard.portrait.url).searchParams.get('token');
    const expires=JSON.parse(Buffer.from(token.split('.')[1],'base64url')).exp*1000;
    while(Date.now()<expires+1200) await new Promise(r=>setTimeout(r,Math.min(10000,expires+1200-Date.now())));
    assert.ok(!(await fetch(publicCard.portrait.url)).ok,'withdrawn portrait link expires in real Storage');
  }
});

test('publication and draft selection serialize without partial visibility',async()=>{
  const a=await f.profile(), b=await f.profile({display_name:'ليلى · شخصية خيالية'});
  const batch=await f.draft(),old=await f.select(batch,a),code=(await f.issue(batch)).packages[0].code;
  const results=await Promise.allSettled([f.publish(batch,old),f.select(batch,b)]);
  assert.equal(results.filter(r=>r.status==='rejected').length,1);
  const publicResult=await f.lookup(code);
  if(publicResult.status!=='unknown') assert.equal(publicResult.beekeeper.display_name,a.display_name);
  else {
    const latest=await f.api(`/staff/batches/${batch.id}/beekeeper`,{token:f.owner.token});
    await f.publish(batch,latest);assert.equal((await f.lookup(code)).beekeeper.display_name,b.display_name);
  }
});
