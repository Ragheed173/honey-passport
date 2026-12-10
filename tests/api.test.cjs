const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { after, before, test } = require('node:test');
const { Pool } = require('pg');

const gateway = process.env.HONEY_TEST_API;
const anon = process.env.HONEY_TEST_ANON;
const service = process.env.HONEY_TEST_SERVICE;
const database = process.env.HONEY_TEST_DATABASE_URL;
const origin = process.env.HONEY_TEST_WEB_ORIGIN || 'http://127.0.0.1:4173';
assert.ok(gateway && anon && service && database, 'Configure the four local Supabase integration test variables.');
const pool = new Pool({ connectionString: database });
const producer = '10000000-0000-4000-8000-000000000001';
const experiment = '40000000-0000-4000-8000-000000000001';
const other = randomUUID();
const users = [];
const visitors = new Set();
const batches = [];
const reviewScans = [];
const codePattern = /^[0-9a-f]{48}$/;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWr0AAAAASUVORK5CYII=', 'base64');
const report = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
let owner;
let marketer;
let outsider;

async function request(path, { method = 'GET', body, headers = {} } = {}) {
    const url = process.env.HONEY_TEST_EDGE && path.startsWith('/functions/v1/api/v1')
        ? process.env.HONEY_TEST_EDGE + path.slice('/functions/v1/api/v1'.length) : gateway + path;
    return fetch(url, {
        method,
        headers: { ...headers, ...(body !== undefined && !Buffer.isBuffer(body)
            ? { 'Content-Type': 'application/json' } : {}) },
        body: body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
    });
}

async function auth(path, key, method, body) {
    const response = await request('/auth/v1/' + path, {
        method, body, headers: { apikey: key, Authorization: 'Bearer ' + key },
    });
    assert.ok(response.ok, 'Supabase Auth test fixture operation failed.');
    return response.json();
}

async function createStaff(producerId, role) {
    const email = `${randomUUID()}@example.invalid`;
    const password = randomUUID() + 'aA7!';
    const user = await auth('admin/users', service, 'POST', { email, password, email_confirm: true });
    users.push(user.id);
    await pool.query('insert into honey.staff_memberships (producer_id, user_id, role) values ($1, $2, $3)',
        [producerId, user.id, role]);
    return (await auth('token?grant_type=password', anon, 'POST', { email, password })).access_token;
}

function cookie(response) {
    const value = response.headers.get('set-cookie')?.split(';', 1)[0];
    if (value) visitors.add(value.split('=')[1].split('.')[0]);
    return value;
}

async function api(path, { method = 'GET', body, token, visit, browser = false, type, expected = 200 } = {}) {
    const headers = {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(visit ? { Cookie: visit } : {}),
        ...(browser ? { Origin: origin } : {}),
        ...(type ? { 'Content-Type': type } : {}),
    };
    const response = await request('/functions/v1/api/v1' + path, { method, body, headers });
    const data = await response.json();
    assert.equal(response.status, expected, `${method} ${path.split('?')[0]} unexpected status (${data.error?.code ?? 'ok'})`);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match(response.headers.get('x-request-id') ?? '', /^[\da-f-]{36}$/);
    if (expected >= 400) {
        assert.deepEqual(Object.keys(data).sort(), ['error', 'request_id']);
        assert.equal(data.request_id, response.headers.get('x-request-id'));
        assert.ok(data.error.code && data.error.message);
    }
    return { data, response, visit: cookie(response) };
}

const browserPost = (path, body, visit, expected) =>
    api(path, { method: 'POST', body, visit, browser: true, expected });
const lookup = (code) => api('/passports/lookup', { method: 'POST', body: { code } });
const draft = () => ({ batch_number: 'API-' + randomUUID(), product_name_ar: 'عسل السدر', origin_ar: 'فلسطين' });

before(async () => {
    await pool.query('insert into honey.producers (id, slug, name_ar, name_en) values ($1, $2, $3, $4)',
        [other, 'api-fixture-' + other, 'منتج تجريبي', 'API test producer']);
    owner = await createStaff(producer, 'producer');
    marketer = await createStaff(producer, 'marketing');
    outsider = await createStaff(other, 'producer');
});

after(async () => {
    try {
        const { rows: objects } = await pool.query(
            'select object_path from honey.batch_attachments where batch_id = any($1::uuid[])', [batches]);
        if (objects.length) {
            const deletion = await request('/storage/v1/object/honey-evidence', {
                method: 'DELETE', body: { prefixes: objects.map((item) => item.object_path) },
                headers: { apikey: service, Authorization: 'Bearer ' + service },
            });
            assert.ok(deletion.ok, 'Storage test fixture cleanup failed.');
        }
        await pool.query('delete from honey.tasting_reviews where visitor_id = any($1::uuid[])', [[...visitors]]);
        await pool.query('delete from honey.scan_events where scan_id = any($1::uuid[])', [reviewScans]);
        await pool.query(`delete from honey.trust_responses where exposure_id in
            (select id from honey.exposures where visitor_id = any($1::uuid[]))`, [[...visitors]]);
        await pool.query(`delete from honey.sample_requests where exposure_id in
            (select id from honey.exposures where visitor_id = any($1::uuid[]))`, [[...visitors]]);
        await pool.query('delete from honey.exposures where visitor_id = any($1::uuid[])', [[...visitors]]);
        await pool.query(`delete from honey.scan_events where package_code_id in
            (select id from honey.package_codes where batch_id = any($1::uuid[]))`, [batches]);
        await pool.query('delete from honey.package_codes where batch_id = any($1::uuid[])', [batches]);
        await pool.query('delete from honey.code_issuances where batch_id = any($1::uuid[])', [batches]);
        await pool.query('delete from honey.batch_attachments where batch_id = any($1::uuid[])', [batches]);
        await pool.query('delete from honey.batches where id = any($1::uuid[])', [batches]);
        for (const user of users) await auth('admin/users/' + user, service, 'DELETE');
        await pool.query('delete from honey.producers where id = $1', [other]);
    } finally {
        await pool.end();
    }
});

test('validation, origin and session boundaries return a stable error envelope', async () => {
    await api('/staff/producers', { expected: 401 });
    await api('/staff/producers', { token: 'bad.bad.bad', expected: 401 });
    const { data } = await api('/staff/producers', { token: owner });
    assert.deepEqual(data.map(({ id }) => id), [producer]);
    const preflight = await request('/functions/v1/api/v1/landing/assignment', {
        method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' },
    });
    // Local Kong may answer OPTIONS before the Edge handler. The credentialed website
    // uses its same-origin proxy. Direct handler CORS is verified independently.
    assert.ok([200, 204].includes(preflight.status));
    assert.ok(preflight.headers.get('access-control-allow-methods')?.includes('POST'));
    const untrusted = await request('/functions/v1/api/v1/landing/assignment', {
        method: 'POST', body: { producer_slug: 'naba-al-safa-demo' }, headers: { Origin: 'https://untrusted.invalid' },
    });
    assert.equal(untrusted.status, 403);
    const rejection = await untrusted.json();
    assert.equal(rejection.error.code, 'forbidden');
    assert.ok(!('variant' in rejection));
    await api('/landing/assignment', { method: 'POST', body: { producer_slug: 'naba-al-safa-demo' }, expected: 403 });
    await browserPost('/passports/scans', { code: 'invalid', scan_id: 'invalid' }, undefined, 400);
    assert.deepEqual((await lookup("invalid-code")).data, { status: 'unknown' });
    await api('/no-route', { expected: 404 });
    await api('/passports/lookup', { expected: 405 });
});

test('producer can issue, upload and publish once; consumers see only selected evidence and explicit scans', async () => {
    const createPath = `/staff/producers/${producer}/batches`;
    const input = draft();
    await api(createPath, { token: marketer, method: 'POST', body: input, expected: 403 });
    await api(createPath, { token: outsider, method: 'POST', body: input, expected: 403 });
    await api(createPath, { token: owner, method: 'POST',
        body: { ...input, harvested_on: '2026-09-14', packed_on: '2026-09-01' }, expected: 400 });
    const { data: created } = await api(createPath, { token: owner, method: 'POST', body: input, expected: 201 });
    batches.push(created.id);
    const batchPath = `/staff/batches/${created.id}`;
    const changed = { ...input, public_notes_ar: 'دفعة للاختبار' };
    await api(batchPath, { token: outsider, method: 'PUT', body: changed, expected: 403 });
    assert.equal((await api(batchPath, { token: owner, method: 'PUT', body: changed })).data.public_notes_ar, changed.public_notes_ar);
    await api(createPath, { token: outsider, expected: 403 });
    assert.ok(!(await api(createPath, { token: marketer })).data.items.some(({ id }) => id === created.id));
    const ownerPage = (await api(createPath + '?limit=1', { token: owner })).data;
    assert.deepEqual(ownerPage.items.map(({ id }) => id), [created.id]);
    const cursor = new URLSearchParams(ownerPage.next_cursor);
    assert.ok(!(await api(createPath + '?' + cursor, { token: owner })).data.items.some(({ id }) => id === created.id));

    const issue = { token: owner, method: 'POST', body: { request_id: randomUUID(), quantity: 2 } };
    await api(batchPath + '/issuances', { ...issue, body: { ...issue.body, quantity: 501 }, expected: 400 });
    const [issueOne, issueTwo] = await Promise.all([api(batchPath + '/issuances', issue), api(batchPath + '/issuances', issue)]);
    assert.deepEqual(issueOne.data, issueTwo.data);
    const { issuance_id, packages } = issueOne.data;
    assert.equal(packages.length, 2);
    assert.notEqual(packages[0].code, packages[1].code);
    const { code, passport_url } = packages[0];
    assert.match(code, codePattern);
    assert.equal(passport_url, `${origin}/p/${code}`);
    await api(batchPath + '/issuances', { ...issue, body: { ...issue.body, quantity: 3 }, expected: 409 });
    const exportPath = `/staff/issuances/${issuance_id}/codes`;
    await api(exportPath, { token: marketer, expected: 403 });
    await api(exportPath, { token: outsider, expected: 403 });
    assert.deepEqual((await api(exportPath, { token: owner })).data, issueOne.data);
    assert.deepEqual((await lookup(code)).data, { status: 'unknown' });

    const photoId = randomUUID();
    const reportId = randomUUID();
    const omitted = randomUUID();
    const upload = (id, kind, type, body, token = owner, expected = 200) =>
        api(`${batchPath}/attachments/${id}?kind=${kind}`, { method: 'PUT', token, type, body, expected });
    await upload(photoId, 'photo', 'image/png', png, marketer, 403);
    await upload(photoId, 'photo', 'image/png', png, outsider, 403);
    await upload(photoId, 'photo', 'image/png', Buffer.from('fake PNG'), owner, 415);
    await upload(photoId, 'lab_report', 'image/png', png, owner, 415);
    await upload(photoId, 'photo', 'image/png', Buffer.alloc(10 * 1024 * 1024 + 1), owner, 413);
    assert.equal((await upload(photoId, 'photo', 'image/png', png)).data.uploaded, true);
    assert.equal((await upload(photoId, 'photo', 'image/png', png)).data.id, photoId);
    const different = Buffer.from(png);
    different[different.length - 1] ^= 1;
    await upload(photoId, 'photo', 'image/png', different, owner, 409);
    await upload(reportId, 'lab_report', 'application/pdf', report);
    await upload(omitted, 'photo', 'image/png', png);
    await api(batchPath + '/attachments', { token: marketer, expected: 403 });
    assert.equal((await api(batchPath + '/attachments', { token: owner })).data.length, 3);
    const publish = { token: owner, method: 'POST', body: { attachment_ids: [photoId, reportId] } };
    assert.equal((await api(batchPath + '/publish', publish)).data.status, 'published');
    assert.equal((await api(batchPath + '/publish', publish)).data.status, 'published');
    await api(batchPath, { token: owner, method: 'PUT', body: changed, expected: 409 });

    const passive = (await lookup(code)).data;
    assert.equal(passive.status, 'registered');
    assert.deepEqual(passive.scans, { count: 0, first_on: null });
    assert.equal(passive.attachments.length, 2);
    assert.ok(passive.attachments.every((item) => item.source === 'producer' && item.expires_in === 300 &&
        !('object_path' in item) && !item.url.includes(omitted)));
    for (const item of passive.attachments) {
        const download = await fetch(item.url);
        assert.equal(download.status, 200);
        assert.deepEqual(Buffer.from(await download.arrayBuffer()), item.kind === 'photo' ? png : report);
    }
    assert.equal((await lookup(code)).data.status, 'registered');
    const { rows: [preScan] } = await pool.query(`select count(*) from honey.scan_events e
        join honey.package_codes c on c.id = e.package_code_id where c.batch_id = $1`, [created.id]);
    assert.equal(preScan.count, '0');

    const scanInputs = [randomUUID(), randomUUID()].map((scan_id) => ({ code, scan_id }));
    const replies = await Promise.all(scanInputs.map((body) => browserPost('/passports/scans', body)));
    assert.deepEqual(replies.map(({ data }) => data.status).sort(), ['previously_scanned', 'registered']);
    assert.ok(replies.every(({ data }) => [1, 2].includes(data.scans.count) && /^\d{4}-\d{2}-\d{2}$/.test(data.scans.first_on)));
    const first = replies.findIndex(({ data }) => data.status === 'registered');
    const replay = (await browserPost('/passports/scans', scanInputs[first], replies[first].visit)).data;
    assert.equal(replay.status, 'registered');
    assert.equal(replay.scans.count, 2);
    const scanned = (await lookup(code)).data;
    assert.equal(scanned.status, 'previously_scanned');
    assert.deepEqual(scanned.scans, replay.scans);
    assert.deepEqual((await browserPost('/passports/scans', { code: 'ff'.repeat(24), scan_id: randomUUID() })).data,
        { status: 'unknown' });
    const { rows: [scanCount] } = await pool.query(`select count(*) from honey.scan_events e
        join honey.package_codes c on c.id = e.package_code_id where c.batch_id = $1`, [created.id]);
    assert.equal(scanCount.count, '2');
    const metrics = (await api(`/staff/producers/${producer}/metrics/scans?since=2026-01-01T00%3A00%3A00Z`, { token: marketer })).data;
    assert.ok(metrics.first_scans >= 1 && metrics.repeat_scans >= 1);
    assert.equal((await api(batchPath + '/archive', { token: owner, method: 'POST' })).data.status, 'archived');
    assert.deepEqual((await lookup(code)).data, { status: 'unknown' });
});

test('signed visitors see one variant, sample retries replay, marketing gets only aggregates', async () => {
    const params = { producer_slug: 'naba-al-safa-demo' };
    const first = await browserPost('/landing/assignment', params);
    const visit = first.visit;
    assert.ok(visit && first.response.headers.get('set-cookie').includes('HttpOnly'));
    const exposure = { exposure_id: first.data.variant.exposure_id };
    assert.deepEqual((await browserPost('/landing/assignment', params, visit)).data, first.data);
    const tampered = visit.replace(/.$/, (last) => last === 'a' ? 'b' : 'a');
    await browserPost('/landing/exposures', exposure, tampered, 403);
    const second = await browserPost('/landing/assignment', params);
    await browserPost('/landing/exposures', exposure, second.visit, 409);
    const sample = { ...exposure, request_id: randomUUID(), full_name: 'زائر تجريبي',
        contact_channel: 'email', contact_value: `${randomUUID()}@example.invalid` };
    await browserPost('/landing/samples', sample, visit, 409);
    await browserPost('/landing/samples', { ...sample, contact_value: 'invalid' }, visit, 400);
    const metricPath = `/staff/experiments/${experiment}/metrics`;
    const before = (await api(metricPath, { token: marketer })).data;
    assert.deepEqual((await browserPost('/landing/exposures', exposure, visit)).data, { recorded: true });
    assert.deepEqual((await browserPost('/landing/exposures', exposure, visit)).data, { recorded: true });
    const [one, two] = await Promise.all([
        browserPost('/landing/samples', sample, visit), browserPost('/landing/samples', sample, visit),
    ]);
    assert.deepEqual(one.data, two.data);
    await browserPost('/landing/samples', { ...sample, request_id: randomUUID() }, visit, 409);
    const versions = (await api(`/staff/producers/${producer}/experiments`, { token: marketer })).data;
    assert.ok(versions.some(({ id }) => id === experiment));
    const metrics = (await api(metricPath, { token: marketer })).data;
    const delta = metrics.find(({ slot }) => slot === first.data.variant.slot);
    const original = before.find(({ slot }) => slot === delta.slot);
    assert.equal(delta.unique_exposed, original.unique_exposed + 1);
    assert.equal(delta.unique_requesting, original.unique_requesting + 1);
    assert.ok(Math.abs(delta.conversion_rate - delta.unique_requesting / delta.unique_exposed) < 1e-9);
    assert.deepEqual(Object.keys(delta).sort(),
        ['conversion_rate', 'slot', 'theme', 'unique_exposed', 'unique_requesting']);
    await api(metricPath, { token: outsider, expected: 403 });
});

test('trust answers follow the order, replay safely and reach staff only as aggregates', async () => {
    const first = await browserPost('/landing/assignment', { producer_slug: 'naba-al-safa-demo' });
    const visit = first.visit;
    const { exposure_id, slot } = first.data.variant;
    const answer = (phase, score, cookie = visit, expected = 200) =>
        browserPost('/landing/trust', { exposure_id, phase, score }, cookie, expected);
    const trustPath = `/staff/experiments/${experiment}/trust`;
    const baseline = (await api(trustPath, { token: marketer })).data.find((row) => row.slot === slot);

    await answer('before', 4, visit.replace(/.$/, (last) => last === 'a' ? 'b' : 'a'), 403);
    await answer('before', 4, null, 403);
    await answer('after', 6, visit, 409);
    await browserPost('/landing/trust', { exposure_id, phase: 'before', score: 9 }, visit, 400);
    await browserPost('/landing/trust', { exposure_id, phase: 'before', score: 4, note: 'x' }, visit, 400);
    const other = await browserPost('/landing/assignment', { producer_slug: 'naba-al-safa-demo' });
    await browserPost('/landing/trust', { exposure_id, phase: 'before', score: 4 }, other.visit, 400);
    assert.deepEqual((await answer('before', 4)).data, { recorded: true });
    assert.deepEqual((await answer('before', 4)).data, { recorded: true });
    await answer('before', 5, visit, 409);
    await browserPost('/landing/exposures', { exposure_id }, visit);
    assert.deepEqual((await answer('after', 6)).data, { recorded: true });
    assert.deepEqual((await answer('after', 6)).data, { recorded: true });
    await answer('after', 7, visit, 409);

    await api(trustPath, { expected: 401 });
    await api(trustPath, { token: outsider, expected: 403 });
    const row = (await api(trustPath, { token: marketer })).data.find((item) => item.slot === slot);
    assert.equal(row.n_trust, baseline.n_trust + 1);
    assert.equal(row.lift_sum, baseline.lift_sum + 2);
    assert.equal(row.lift_sum_squares, baseline.lift_sum_squares + 4);
    assert.equal(row.unique_exposed, baseline.unique_exposed + 1);
    assert.deepEqual(Object.keys(row).sort(), ['lift_sum', 'lift_sum_squares', 'mean_after', 'mean_before',
        'n_trust', 'slot', 'theme', 'unique_exposed', 'unique_requesting']);
});

test('only a visitor who scanned a jar can review it, and every passport shows the summary', async () => {
    const code = 'de'.repeat(24);
    const base = (await lookup(code)).data.reviews;
    const scan_id = randomUUID();
    reviewScans.push(scan_id);
    const { visit } = await browserPost('/passports/scans', { code, scan_id });
    const body = { code, scan_id, rating: 5, tags: ['natural', 'thick'] };
    await browserPost('/passports/reviews', body, undefined, 403);
    await browserPost('/passports/reviews', { ...body, rating: 9 }, visit, 400);
    await browserPost('/passports/reviews', { ...body, scan_id: randomUUID() }, visit, 400);
    const { data } = await browserPost('/passports/reviews', body, visit);
    assert.equal(data.recorded, true);
    assert.equal(data.reviews.count, base.count + 1);
    assert.deepEqual((await browserPost('/passports/reviews', body, visit)).data, data);
    await browserPost('/passports/reviews', { ...body, rating: 2 }, visit, 409);
    assert.deepEqual((await lookup(code)).data.reviews, data.reviews);
    assert.deepEqual(Object.keys(data.reviews).sort(), ['average', 'count', 'tags']);
});

test('public write quotas are enforced and return a retry interval', async () => {
    const { visit } = await browserPost('/landing/assignment', { producer_slug: 'naba-al-safa-demo' });
    // Two adjacent fixed windows can overlap a test run begun at the end of a minute.
    let limited;
    for (let attempt = 0; attempt < 61 && !limited; attempt += 1) {
        const response = await request('/functions/v1/api/v1/passports/scans', {
            method: 'POST', body: { code: 'invalid', scan_id: randomUUID() },
            headers: { Origin: origin, Cookie: visit },
        });
        const body = await response.json();
        if (response.status === 429) {
            assert.equal(body.error.code, 'rate_limited');
            assert.ok(Number(response.headers.get('retry-after')) > 0);
            limited = true;
        } else {
            assert.equal(response.status, 200);
            assert.deepEqual(body, { status: 'unknown' });
        }
    }
    assert.ok(limited, 'A single visitor should hit the scan rate limit.');
});
