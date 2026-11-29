const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');

const apiUrl = process.env.HONEY_TEST_API;
const anonKey = process.env.HONEY_TEST_ANON;
const serviceKey = process.env.HONEY_TEST_SERVICE;
const databaseUrl = process.env.HONEY_TEST_DATABASE_URL;
assert.ok(apiUrl && anonKey && serviceKey && databaseUrl, 'Set the four local gateway test variables from Supabase CLI status.');
const pool = new Pool({ connectionString: databaseUrl });
const demoProducer = '10000000-0000-4000-8000-000000000001';
const visitorId = randomUUID();
let userId;
let batchId;
let objectPath;

async function call(path, key, { method = 'POST', body, userToken = key, type = 'application/json', expected = 200 } = {}) {
    const response = await fetch(apiUrl + path, {
        method,
        headers: { apikey: key, Authorization: `Bearer ${userToken}`, 'Content-Type': type },
        body: body && (type === 'application/json' ? JSON.stringify(body) : body),
    });
    const text = await response.text();
    const result = text && response.headers.get('content-type')?.includes('application/json')
        ? JSON.parse(text) : text;
    const allowed = Array.isArray(expected) ? expected : [expected];
    const route = path.split('/').slice(0, path.startsWith('/rest/v1/rpc/') ? 5 : 4).join('/');
    const reason = result?.code === '42501' ? result.message : result?.code ?? result?.error ?? '';
    assert.ok(allowed.includes(response.status), `${method} ${route} returned ${response.status} ${reason}`);
    return result;
}

async function run() {
    const email = `${randomUUID()}@example.invalid`;
    const password = randomUUID() + 'aA7!';
    const user = await call('/auth/v1/admin/users', serviceKey, {
        body: { email, password, email_confirm: true }, expected: [200, 201],
    });
    userId = user.id;
    await pool.query("insert into honey.staff_memberships (producer_id, user_id, role) values ($1, $2, 'producer')",
        [demoProducer, userId]);
    const auth = await call('/auth/v1/token?grant_type=password', anonKey, { body: { email, password } });

    const staff = (name, body) => call('/rest/v1/rpc/' + name, anonKey, { body, userToken: auth.access_token });
    const server = (name, body) => call('/rest/v1/rpc/' + name, serviceKey, { body });
    const draft = await staff('honey_create_batch', {
        p_producer_id: demoProducer, p_batch_number: 'HTTP-' + randomUUID(), p_product_name_ar: 'عسل السدر',
        p_origin_ar: 'فلسطين',
    });
    batchId = draft.id;
    assert.equal(draft.status, 'draft');
    const [unit] = await staff('honey_issue_codes', {
        p_batch_id: batchId, p_request_id: randomUUID(), p_quantity: 1,
    });
    const [exported] = await staff('honey_export_codes', { p_issuance_id: unit.issuance_id });
    assert.deepEqual(exported, unit);
    assert.deepEqual(await server('honey_get_passport', { p_code: unit.code }), { status: 'unknown' });
    await call('/rest/v1/rpc/honey_get_passport', anonKey, {
        body: { p_code: unit.code }, expected: [401, 403, 404],
    });

    const [producer] = await staff('honey_staff_producers', {});
    assert.equal(producer.id, demoProducer);
    const file = await staff('honey_prepare_attachment', {
        p_batch_id: batchId, p_attachment_id: randomUUID(), p_kind: 'photo', p_content_type: 'image/png',
    });
    objectPath = file.object_path;
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWr0AAAAASUVORK5CYII=', 'base64');
    await call('/storage/v1/object/honey-evidence/' + objectPath, anonKey, {
        body: png, userToken: auth.access_token, type: 'image/png', expected: [200, 201],
    });
    await call('/storage/v1/object/public/honey-evidence/' + objectPath, anonKey, {
        method: 'GET', expected: [400, 401, 403, 404],
    });
    await staff('honey_publish_batch', { p_batch_id: batchId, p_attachment_ids: [file.id] });
    const passport = await server('honey_get_passport', { p_code: unit.code });
    assert.equal(passport.status, 'registered');
    assert.equal(passport.attachments[0].object_path, objectPath);
    const signed = await call('/storage/v1/object/sign/honey-evidence/' + objectPath, serviceKey, {
        body: { expiresIn: 60 },
    });
    const image = await fetch(apiUrl + '/storage/v1' + signed.signedURL);
    assert.equal(image.status, 200);
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);

    const [assignment] = await server('honey_assign_variant', { p_producer_slug: 'naba-al-safa-demo', p_visitor_id: visitorId });
    const exposure = { p_exposure_id: assignment.exposure_id, p_visitor_id: visitorId };
    assert.equal(await server('honey_record_exposure', exposure), true);
    assert.match(await server('honey_submit_sample', {
        ...exposure, p_request_id: randomUUID(), p_full_name: 'Demo', p_contact_channel: 'email',
        p_contact_value: 'smoke@example.invalid',
    }), /^[0-9a-f-]{36}$/);
    console.log('Passed live Auth, PostgREST role boundary, QR export, private Storage upload, signed read, and sample RPC smoke.');
}

run().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
}).finally(async () => {
    try {
        if (objectPath) {
            await call('/storage/v1/object/honey-evidence', serviceKey, {
                method: 'DELETE', body: { prefixes: [objectPath] },
            });
        }
        await pool.query(`delete from honey.sample_requests where exposure_id in
            (select id from honey.exposures where visitor_id = $1)`, [visitorId]);
        await pool.query('delete from honey.exposures where visitor_id = $1', [visitorId]);
        if (batchId) {
            await pool.query('delete from honey.package_codes where batch_id = $1', [batchId]);
            await pool.query('delete from honey.code_issuances where batch_id = $1', [batchId]);
            await pool.query('delete from honey.batch_attachments where batch_id = $1', [batchId]);
            await pool.query('delete from honey.batches where id = $1', [batchId]);
        }
        if (userId) {
            await call('/auth/v1/admin/users/' + userId, serviceKey, { method: 'DELETE' });
        }
    } finally {
        await pool.end();
    }
}).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
