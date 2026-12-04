const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0mEAAAAASUVORK5CYII=', 'base64');
async function fixtures() {
  const origin = process.env.HONEY_TEST_WEB_ORIGIN;
  const gateway = process.env.HONEY_TEST_API;
  const edge = process.env.HONEY_TEST_EDGE || gateway + '/functions/v1/api/v1';
  const anon = process.env.HONEY_TEST_ANON, service = process.env.HONEY_TEST_SERVICE;
  assert.ok(origin && gateway && anon && service && process.env.HONEY_TEST_DATABASE_URL, 'Set the documented integration environment.');
  const pool = new Pool({ connectionString: process.env.HONEY_TEST_DATABASE_URL });
  const producer = randomUUID(), other = randomUUID(), users = [];
  const objects = new Set();
  async function auth(path, key, method, body) {
    const response = await fetch(gateway + '/auth/v1/' + path, { method,
      headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined });
    assert.ok(response.ok, 'Synthetic Auth operation failed');
    return response.json();
  }
  async function user(id, role) {
    const email = `beekeeper-${randomUUID()}@example.invalid`, password = randomUUID() + 'aA7!';
    const created = await auth('admin/users', service, 'POST', { email, password, email_confirm:true });
    users.push(created.id);
    await pool.query('insert into honey.staff_memberships(producer_id,user_id,role) values ($1,$2,$3)', [id,created.id,role]);
    const session = await auth('token?grant_type=password', anon, 'POST', { email,password });
    return { id:created.id, email,password,token:session.access_token };
  }
  async function api(path, { method='GET',body,token,expected=200,type,headers={} } = {}) {
    const response = await fetch(edge + path, { method, headers: { Origin:origin,
      ...(token ? { Authorization:'Bearer '+token } : {}),
      ...(body !== undefined ? { 'Content-Type':type || 'application/json' } : {}), ...headers },
      body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
      signal:AbortSignal.timeout(30000) });
    const data = await response.json();
    assert.equal(response.status,expected,`${method} ${path}: ${data.error?.code || 'ok'}`);
    assert.equal(response.headers.get('cache-control'),'no-store');
    return data;
  }
  async function cleanup() {
    try {
      const {rows}=await pool.query('select object_path from honey.beekeeper_portraits where producer_id=any($1::uuid[])',[[producer,other]]);
      rows.forEach(r=>objects.add(r.object_path));
      if(objects.size) {
        const deleted=await fetch(gateway+'/storage/v1/object/honey-portraits',{method:'DELETE',
          headers:{apikey:service,Authorization:'Bearer '+service,'Content-Type':'application/json'},body:JSON.stringify({prefixes:[...objects]})});
        assert.ok(deleted.ok,'Remove synthetic portrait objects');
      }
      await pool.query(`delete from honey.scan_events where package_code_id in (select c.id from honey.package_codes c join honey.batches b on b.id=c.batch_id where b.producer_id=any($1::uuid[]))`,[[producer,other]]);
      await pool.query(`delete from honey.package_codes where batch_id in (select id from honey.batches where producer_id=any($1::uuid[]))`,[[producer,other]]);
      for (const table of ['code_issuances','batch_attachments','batch_beekeepers','beekeeper_consents'])
        await pool.query(`delete from honey.${table} where producer_id=any($1::uuid[])`,[[producer,other]]);
      await pool.query('update honey.beekeeper_profiles set portrait_id=null where producer_id=any($1::uuid[])',[[producer,other]]);
      for (const table of ['beekeeper_portraits','beekeeper_profiles','batches','staff_memberships'])
        await pool.query(`delete from honey.${table} where producer_id=any($1::uuid[])`,[[producer,other]]);
      for(const id of users) await auth('admin/users/'+id,service,'DELETE');
      await pool.query('delete from honey.producers where id=any($1::uuid[])',[[producer,other]]);
    } finally { await pool.end(); }
  }
  try {
    for(const id of [producer,other]) await pool.query('insert into honey.producers(id,slug,name_ar,name_en) values($1,$2,$3,$4)',
      [id,'beekeeper-qa-'+id,'منحل خيالي للاختبار','Fictional verification apiary']);
    const owner=await user(producer,'producer'), marketer=await user(producer,'marketing'), outsider=await user(other,'producer');
    const draft=async (id=producer, token=owner.token)=>api(`/staff/producers/${id}/batches`,{method:'POST',token,expected:201,
      body:{batch_number:'BEE-QA-'+randomUUID(),product_name_ar:'عسل تجريبي',origin_ar:'فلسطين · بيانات خيالية'}});
    const profile=async (overrides={},id=randomUUID(),expected_revision=0)=>api(`/staff/producers/${producer}/beekeepers/${id}`,{
      method:'PUT',token:owner.token,body:{display_name:'سليم · شخصية خيالية',story_ar:'قصة خيالية للتجربة، وليست بيانات شخص حقيقي.',
        locality_ar:'منطقة تجريبية',is_demo:true,portrait_id:null,expected_revision,...overrides}});
    const issue=async batch=>api(`/staff/batches/${batch.id}/issuances`,{method:'POST',token:owner.token,body:{request_id:randomUUID(),quantity:1}});
    const lookup=async code=>api('/passports/lookup',{method:'POST',body:{code}});
    const select=async(batch,p)=>api(`/staff/batches/${batch.id}/beekeeper`,{method:'PUT',token:owner.token,
      body:{profile_id:p.id,expected_revision:p.revision,selection_id:randomUUID(),consent_confirmed:true}});
    const publish=async(batch, selection)=>api(`/staff/batches/${batch.id}/publish`,{method:'POST',token:owner.token,
      body:{attachment_ids:[],...(selection!==undefined?{beekeeper_selection_id:selection.state==='none'?null:selection.selection_id}:{})}});
    return {origin,gateway,edge,anon,producer,other,owner,marketer,outsider,pool,api,cleanup,draft,profile,issue,lookup,select,publish,png};
  } catch(error) { await cleanup(); throw error; }
}
module.exports={fixtures,png};
