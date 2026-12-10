const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { after, test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { Pool } = require('pg');

const databaseUrl = process.env.HONEY_TEST_DATABASE_URL;
assert.ok(databaseUrl, 'Set HONEY_TEST_DATABASE_URL to the local, seeded Supabase database.');
const pool = new Pool({ connectionString: databaseUrl, max: 5 });
after(() => pool.end());

const demoProducer = '10000000-0000-4000-8000-000000000001';
const demoPublishedBatch = '20000000-0000-4000-8000-000000000001';
const demoDraftBatch = '20000000-0000-4000-8000-000000000002';
const demoExperiment = '40000000-0000-4000-8000-000000000001';
const demoSlug = 'naba-al-safa-demo';
const demoCode = 'de'.repeat(24);

const issueSql = 'select * from public.honey_issue_codes($1, $2, $3)';
const scanSql = 'select public.honey_record_scan($1, $2) as status';
const assignSql = 'select * from public.honey_assign_variant($1, $2)';
const exposeSql = 'select public.honey_record_exposure($1, $2) as recorded';
const submitSql = 'select public.honey_submit_sample($1, $2, $3, $4, $5, $6) as id';
const passportSql = 'select public.honey_get_passport($1) as passport';
const summarySql = 'select public.honey_scan_summary($1) as scans';
const fixtureContact = ['Demo Visitor', 'email', 'sample@example.invalid'];

async function identity(client, role, userId = '') {
    assert.ok(['anon', 'authenticated', 'service_role'].includes(role));
    await client.query(`set local role ${role}`);
    await client.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
}

async function asRole(client, role, userId, query, values = []) {
    await client.query('savepoint role_check');
    try {
        await identity(client, role, userId);
        const { rows } = await client.query(query, values);
        await client.query('reset role');
        await client.query('release savepoint role_check');
        return rows;
    } catch (error) {
        await client.query('rollback to savepoint role_check');
        await client.query('release savepoint role_check');
        throw error;
    }
}

async function createStaff(client, producerId, role) {
    const id = randomUUID();
    await client.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@example.invalid`]);
    await client.query('insert into honey.staff_memberships (producer_id, user_id, role) values ($1, $2, $3)',
        [producerId, id, role]);
    return id;
}

test('tenant policies, passport publication, experiment lifecycle and contact isolation', async (t) => {
    const client = await pool.connect();
    await client.query('begin');
    t.after(async () => {
        await client.query('rollback');
        client.release();
    });

    const owner = await createStaff(client, demoProducer, 'producer');
    const marketer = await createStaff(client, demoProducer, 'marketing');
    const otherProducer = randomUUID();
    await client.query('insert into honey.producers (id, slug, name_ar, name_en) values ($1, $2, $3, $4)',
        [otherProducer, `test-${otherProducer}`, 'منتج تجريبي آخر', 'Second test producer']);
    const outsider = await createStaff(client, otherProducer, 'producer');
    const staff = (user, query, args) => asRole(client, 'authenticated', user, query, args);
    const backend = (query, args) => asRole(client, 'service_role', '', query, args);
    const anon = (query, args) => asRole(client, 'anon', '', query, args);

    await t.test('anonymous has no database passport, storage or write grants', async () => {
        await assert.rejects(anon(passportSql, [demoCode]), { code: '42501' });
        await assert.rejects(anon(scanSql, [demoCode, randomUUID()]), { code: '42501' });
        await assert.rejects(anon(summarySql, [demoCode]), { code: '42501' });
        await assert.rejects(anon(submitSql, [randomUUID(), randomUUID(), randomUUID(), ...fixtureContact]), { code: '42501' });
        await assert.rejects(anon('select * from honey.batches'), { code: '42501' });
        await assert.rejects(backend('select * from honey.sample_contacts'), { code: '42501' });
        await assert.rejects(anon('select * from public.honey_staff_producers()'), { code: '42501' });
        const { rows: [bucket] } = await client.query("select public from storage.buckets where id = 'honey-evidence'");
        assert.equal(bucket.public, false);
    });

    let draftCode;
    let attachment;
    let pending;
    let omitted;
    await t.test('producer-scoped writes and draft reads differ from marketing visibility', async () => {
        const list = 'select id from public.honey_staff_batches($1)';
        const ownerBatches = await staff(owner, list, [demoProducer]);
        assert.ok(ownerBatches.some((row) => row.id === demoDraftBatch));
        assert.deepEqual(await staff(marketer, list, [demoProducer]), [{ id: demoPublishedBatch }]);
        assert.deepEqual(await staff(outsider, list, [demoProducer]), []);
        const create = 'select * from public.honey_create_batch($1, $2, $3, $4)';
        const draft = [demoProducer, 'TEST-NEW', 'عسل السدر', 'فلسطين'];
        await assert.rejects(staff(marketer, create, draft), { code: '42501' });
        await assert.rejects(staff(outsider, create, draft), { code: '42501' });
        const [created] = await staff(owner, create, draft);
        assert.equal(created.status, 'draft');
        const [updated] = await staff(owner, 'select * from public.honey_update_draft($1, $2, $3, $4)',
            [created.id, 'TEST-EDITED', 'عسل السدر', 'فلسطين']);
        assert.equal(updated.batch_number, 'TEST-EDITED');
        const outsiderIssuance = [demoDraftBatch, randomUUID(), 1];
        await assert.rejects(staff(outsider, issueSql, outsiderIssuance), { code: '42501' });
        await assert.rejects(staff(marketer, issueSql, outsiderIssuance), { code: '42501' });
        await assert.rejects(staff(owner, 'update honey.batches set status = status'), { code: '42501' });
        const issueRequest = randomUUID();
        const [issued] = await staff(owner, issueSql, [demoDraftBatch, issueRequest, 1]);
        await assert.rejects(staff(owner, issueSql, [demoDraftBatch, issueRequest, 2]), { code: '22023' });
        assert.match(issued.code, /^[0-9a-f]{48}$/);
        draftCode = issued.code;
        await assert.rejects(staff(outsider, 'select * from public.honey_export_codes($1)', [issued.issuance_id]),
            { code: '42501' });
        assert.deepEqual(await staff(owner, 'select * from public.honey_export_codes($1)', [issued.issuance_id]), [issued]);
        assert.deepEqual(await backend(passportSql, [draftCode]), [{ passport: { status: 'unknown' } }]);
        assert.deepEqual(await backend(scanSql, [draftCode, randomUUID()]), [{ status: 'unknown' }]);
        assert.deepEqual(await backend(summarySql, [draftCode]), [{ scans: null }]);
        assert.deepEqual(await backend(summarySql, ['0'.repeat(48)]), [{ scans: null }]);
    });

    await t.test('storage accepts registered paths from the owning producer and publishes selected uploads', async () => {
        const prepare = 'select * from public.honey_prepare_attachment($1, $2, $3, $4)';
        const upload = "insert into storage.objects (bucket_id, name) values ('honey-evidence', $1)";
        const list = "select name from storage.objects where bucket_id = 'honey-evidence'";
        const selection = 'select status from public.honey_publish_batch($1, $2)';
        const args = [demoDraftBatch, randomUUID(), 'photo', 'image/png'];
        [attachment] = await staff(owner, prepare, args);
        assert.deepEqual(await staff(owner, prepare, args), [attachment]);
        [omitted] = await staff(owner, prepare, [demoDraftBatch, randomUUID(), 'photo', 'image/webp']);
        [pending] = await staff(owner, prepare, [demoDraftBatch, randomUUID(), 'lab_report', 'application/pdf']);
        const [report] = await staff(owner, prepare, [demoDraftBatch, randomUUID(), 'lab_report', 'application/pdf']);
        await assert.rejects(staff(outsider, upload, [attachment.object_path]), { code: '42501' });
        await assert.rejects(staff(marketer, upload, [attachment.object_path]), { code: '42501' });
        await assert.rejects(staff(owner, upload, ['unregistered.png']), { code: '42501' });
        await assert.rejects(staff(owner, selection, [demoDraftBatch, [pending.id]]), { code: '22023' });
        await staff(owner, upload, [attachment.object_path]);
        await staff(owner, upload, [omitted.object_path]);
        await staff(owner, upload, [report.object_path]);
        assert.deepEqual(await staff(outsider, list), []);
        assert.deepEqual(await staff(marketer, list), []);
        assert.deepEqual(await anon(list), []);
        assert.ok((await staff(owner, list)).some((row) => row.name === attachment.object_path));
        assert.deepEqual(await staff(owner, selection, [demoDraftBatch, [attachment.id, report.id]]), [{ status: 'published' }]);
        assert.deepEqual(await staff(owner, selection, [demoDraftBatch, [report.id, attachment.id]]), [{ status: 'published' }]);
        await assert.rejects(staff(owner, selection, [demoDraftBatch, [omitted.id]]), { code: '22023' });
        await assert.rejects(staff(owner, upload, [pending.object_path]), { code: '42501' });
        const [{ passport }] = await backend(passportSql, [draftCode]);
        assert.equal(passport.status, 'registered');
        assert.equal(passport.batch.number, 'DEMO-DRAFT');
        assert.deepEqual(passport.attachments.map((a) => [a.kind, a.object_path]),
            [['photo', attachment.object_path], ['lab_report', report.object_path]]);
        assert.equal(passport.batch.id, undefined);
        await staff(owner, 'select * from public.honey_archive_batch($1)', [demoDraftBatch]);
        assert.deepEqual(await backend(passportSql, [draftCode]), [{ passport: { status: 'unknown' } }]);
    });

    await t.test('only exposed visitors count, requests are bound to a visitor, and copy is frozen at activation', async () => {
        const visitorId = randomUUID();
        const [assigned] = await backend(assignSql, [demoSlug, visitorId]);
        assert.deepEqual(await backend(assignSql, [demoSlug, visitorId]), [assigned]);
        const requestId = randomUUID();
        const request = [assigned.exposure_id, visitorId, requestId, ...fixtureContact];
        const metrics = 'select * from public.honey_experiment_metrics($1)';
        const before = await staff(marketer, metrics, [demoExperiment]);
        assert.equal(before.length, 3);
        await assert.rejects(backend(submitSql, request), { code: '55000' });
        await assert.rejects(backend(submitSql, [assigned.exposure_id, randomUUID(), requestId, ...fixtureContact]),
            { code: '22023' });
        assert.deepEqual(await backend(exposeSql, [assigned.exposure_id, randomUUID()]), [{ recorded: false }]);
        for (let index = 0; index < 2; index += 1) {
            assert.deepEqual(await backend(exposeSql, [assigned.exposure_id, visitorId]), [{ recorded: true }]);
        }
        const [submission] = await backend(submitSql, request);
        assert.deepEqual(await backend(submitSql, request), [submission]);
        await assert.rejects(backend(submitSql, [...request.slice(0, 5), 'changed@example.invalid']), { code: '22023' });
        await assert.rejects(backend(submitSql, [assigned.exposure_id, visitorId, randomUUID(), ...fixtureContact]),
            { code: '23505' });
        const after = await staff(marketer, metrics, [demoExperiment]);
        const beforeSlot = before.find((row) => row.slot === assigned.slot);
        const afterSlot = after.find((row) => row.slot === assigned.slot);
        assert.equal(BigInt(afterSlot.unique_exposed), BigInt(beforeSlot.unique_exposed) + 1n);
        assert.equal(BigInt(afterSlot.unique_requesting), BigInt(beforeSlot.unique_requesting) + 1n);
        assert.deepEqual(Object.keys(afterSlot).sort(), ['conversion_rate', 'slot', 'theme', 'unique_exposed', 'unique_requesting']);
        await assert.rejects(staff(outsider, metrics, [demoExperiment]), { code: '42501' });
        await assert.rejects(staff(marketer, 'select * from honey.sample_contacts'), { code: '42501' });
        await assert.rejects(staff(owner, 'select * from honey.sample_contacts'), { code: '42501' });

        await client.query('savepoint variant_guard');
        await assert.rejects(client.query("update honey.variants set headline_ar = 'changed' where experiment_id = $1",
            [demoExperiment]), { code: '55000' });
        await client.query('rollback to savepoint variant_guard');
        const versionTwo = randomUUID();
        await client.query('insert into honey.experiments (id, producer_id, version) values ($1, $2, 2)',
            [versionTwo, demoProducer]);
        await assert.rejects(backend('select public.honey_activate_experiment($1)', [versionTwo]), { code: '55000' });
        await client.query(`insert into honey.variants (experiment_id, slot, theme, headline_ar, body_ar)
            select $1, slot, theme, headline_ar || ' ٢', body_ar from honey.variants where experiment_id = $2`,
            [versionTwo, demoExperiment]);
        await backend('select public.honey_activate_experiment($1)', [versionTwo]);
        const [newAssignment] = await backend(assignSql, [demoSlug, visitorId]);
        assert.equal(newAssignment.version, 2);
        assert.notEqual(newAssignment.exposure_id, assigned.exposure_id);
        assert.deepEqual(await staff(marketer, metrics, [demoExperiment]), after);
        assert.deepEqual(await backend(submitSql, request), [submission]);
    });
});

async function race(role, userId, query, firstArgs, secondArgs) {
    const first = await pool.connect();
    const second = await pool.connect();
    let competing;
    try {
        for (const session of [first, second]) {
            await session.query('begin');
            await session.query("set local statement_timeout = '12s'");
            await identity(session, role, userId);
        }
        const winner = (await first.query(query, firstArgs)).rows;
        competing = second.query(query, secondArgs).then(({ rows }) => ({ rows }), (error) => ({ error }));

        let blocked = false;
        for (let attempt = 0; attempt < 100; attempt += 1) {
            const { rows: [lock] } = await pool.query('select $1 = any(pg_blocking_pids($2)) as blocked',
                [first.processID, second.processID]);
            if (lock.blocked) {
                blocked = true;
                break;
            }
            await delay(20);
        }
        assert.ok(blocked, 'The second session should wait for the first transaction');
        await first.query('commit');
        const result = await competing;
        if (result.error) throw result.error;
        await second.query('commit');
        return [winner, result.rows];
    } finally {
        await first.query('rollback');
        if (competing) await competing;
        await second.query('rollback');
        first.release();
        second.release();
    }
}

test('concurrent issuance, scans, assignment and sample retries commit only once', async (t) => {
    const bootstrap = await pool.connect();
    const issuanceRequest = randomUUID();
    const visitorId = randomUUID();
    let owner;
    try {
        await bootstrap.query('begin');
        owner = await createStaff(bootstrap, demoProducer, 'producer');
        await bootstrap.query('commit');
    } catch (error) {
        await bootstrap.query('rollback');
        throw error;
    } finally {
        bootstrap.release();
    }
    t.after(async () => {
        const cleanup = await pool.connect();
        try {
            await cleanup.query('begin');
            await cleanup.query(`delete from honey.sample_requests where exposure_id in
                (select id from honey.exposures where visitor_id = $1)`, [visitorId]);
            await cleanup.query('delete from honey.exposures where visitor_id = $1', [visitorId]);
            await cleanup.query(`delete from honey.scan_events where package_code_id in
                (select c.id from honey.package_codes c join honey.code_issuances i on i.id = c.issuance_id
                where i.producer_id = $1 and i.request_id = $2)`, [demoProducer, issuanceRequest]);
            await cleanup.query(`delete from honey.package_codes where issuance_id in
                (select id from honey.code_issuances where producer_id = $1 and request_id = $2)`, [demoProducer, issuanceRequest]);
            await cleanup.query('delete from honey.code_issuances where producer_id = $1 and request_id = $2',
                [demoProducer, issuanceRequest]);
            await cleanup.query('delete from auth.users where id = $1', [owner]);
            await cleanup.query('commit');
        } catch (error) {
            await cleanup.query('rollback');
            throw error;
        } finally {
            cleanup.release();
        }
    });

    const issuance = [demoPublishedBatch, issuanceRequest, 2];
    const [issued, retried] = await race('authenticated', owner, issueSql, issuance, issuance);
    assert.deepEqual(issued, retried);
    assert.equal(issued.length, 2);
    assert.equal(new Set(issued.map((item) => item.code)).size, 2);

    const code = issued[0].code;
    const { rows: [fresh] } = await pool.query(passportSql, [issued[1].code]);
    assert.deepEqual(fresh.passport.scans, { count: 0, first_on: null });
    const scanId = randomUUID();
    const [firstScan, repeatScan] = await race('service_role', '', scanSql, [code, scanId], [code, randomUUID()]);
    assert.deepEqual(firstScan, [{ status: 'registered' }]);
    assert.deepEqual(repeatScan, [{ status: 'previously_scanned' }]);
    const { rows: [counts] } = await pool.query(`select count(*) as total, count(*) filter (where is_first) as first
        from honey.scan_events s join honey.package_codes c on c.id = s.package_code_id where c.code = $1`, [code]);
    assert.deepEqual(counts, { total: '2', first: '1' });
    const { rows: replay } = await pool.query(scanSql, [code, scanId]);
    assert.deepEqual(replay, firstScan);
    const { rows: [pass] } = await pool.query(passportSql, [code]);
    assert.equal(pass.passport.status, 'previously_scanned');
    const { rows: [{ today }] } = await pool.query("select ((now() at time zone 'Asia/Qatar')::date)::text as today");
    assert.deepEqual(pass.passport.scans, { count: 2, first_on: today });
    const { rows: [summary] } = await pool.query(summarySql, [code]);
    assert.deepEqual(summary.scans, pass.passport.scans);

    const [assignment, sameAssignment] = await race('service_role', '', assignSql,
        [demoSlug, visitorId], [demoSlug, visitorId]);
    assert.equal(assignment.length, 1);
    assert.deepEqual(assignment, sameAssignment);
    const exposureId = assignment[0].exposure_id;
    await pool.query(exposeSql, [exposureId, visitorId]);
    const request = [exposureId, visitorId, randomUUID(), ...fixtureContact];
    const [created, sameSubmission] = await race('service_role', '', submitSql, request, request);
    assert.equal(created.length, 1);
    assert.deepEqual(created, sameSubmission);
    const { rows: [contactCount] } = await pool.query(`select count(*) from honey.sample_requests r
        join honey.sample_contacts c on c.request_id = r.id where r.exposure_id = $1`, [exposureId]);
    assert.equal(contactCount.count, '1');
});

test('a request refused by a narrow rate budget does not consume the global budget', async () => {
    const hash = (label) => require('node:crypto').createHash('sha256').update(label + randomUUID()).digest('hex');
    const narrow = hash('narrow');
    const shared = hash('shared');
    const checks = (narrowMax) => JSON.stringify([
        { scope: 'fairness_test_narrow', key_hash: narrow, max_hits: narrowMax, seconds: 3600 },
        { scope: 'fairness_test_global', key_hash: shared, max_hits: 10, seconds: 3600 },
    ]);
    const limit = async (narrowMax) => (await pool.query(
        'select public.honey_check_api_limits($1::jsonb) as wait', [checks(narrowMax)])).rows[0].wait;
    const hits = async () => (await pool.query(
        'select scope, hits from honey.api_rate_buckets where key_hash in ($1, $2)', [narrow, shared])).rows
        .reduce((all, row) => ({ ...all, [row.scope]: row.hits }), {});
    try {
        assert.equal(await limit(1), 0);
        for (let attempt = 0; attempt < 5; attempt += 1) assert.ok(await limit(1) > 0);
        assert.deepEqual(await hits(), { fairness_test_narrow: 1, fairness_test_global: 1 });
    } finally {
        await pool.query('delete from honey.api_rate_buckets where key_hash in ($1, $2)', [narrow, shared]);
    }
});

test('trust answers are ordered, idempotent, private and aggregated without identifiers', async (t) => {
    const client = await pool.connect();
    await client.query('begin');
    t.after(async () => {
        await client.query('rollback');
        client.release();
    });
    const marketer = await createStaff(client, demoProducer, 'marketing');
    const otherProducer = randomUUID();
    await client.query('insert into honey.producers (id, slug, name_ar, name_en) values ($1, $2, $3, $4)',
        [otherProducer, `test-${otherProducer}`, 'منتج تجريبي آخر', 'Second test producer']);
    const outsider = await createStaff(client, otherProducer, 'producer');
    const backend = (query, args) => asRole(client, 'service_role', '', query, args);
    const staff = (user, query, args) => asRole(client, 'authenticated', user, query, args);
    const anon = (query, args) => asRole(client, 'anon', '', query, args);
    const trustSql = 'select public.honey_record_trust($1, $2, $3, $4::smallint) as result';
    const metricsSql = 'select * from public.honey_trust_metrics($1)';
    const visitor = randomUUID();
    const stranger = randomUUID();
    const [assigned] = await backend(assignSql, [demoSlug, visitor]);
    const exposure = assigned.exposure_id;
    const baseline = (await staff(marketer, metricsSql, [demoExperiment])).find((row) => row.slot === assigned.slot);

    await t.test('the answers can only follow the documented order and rules', async () => {
        await assert.rejects(backend(trustSql, [exposure, visitor, 'after', 5]), { code: '55000', message: 'trust_before_required' });
        await assert.rejects(backend(trustSql, [exposure, stranger, 'before', 5]), { code: '22023', message: 'exposure_not_found' });
        for (const bad of [0, 8]) {
            await assert.rejects(backend(trustSql, [exposure, visitor, 'before', bad]), { code: '22023' });
        }
        await assert.rejects(backend(trustSql, [exposure, visitor, 'during', 4]), { code: '22023' });
        const [first] = await backend(trustSql, [exposure, visitor, 'before', 4]);
        assert.equal(first.result.recorded, true);
        const [replay] = await backend(trustSql, [exposure, visitor, 'before', 4]);
        assert.deepEqual(replay.result, first.result);
        await assert.rejects(backend(trustSql, [exposure, visitor, 'before', 5]), { code: '22023', message: 'trust_before_conflict' });
        await backend(trustSql, [exposure, visitor, 'after', 6]);
        await backend(trustSql, [exposure, visitor, 'after', 6]);
        await assert.rejects(backend(trustSql, [exposure, visitor, 'after', 7]), { code: '22023', message: 'trust_after_conflict' });
    });

    await t.test('raw answers are not readable by any API role', async () => {
        for (const run of [
            () => backend('select * from honey.trust_responses'),
            () => anon('select * from honey.trust_responses'),
            () => staff(marketer, 'select * from honey.trust_responses'),
        ]) await assert.rejects(run(), { code: '42501' });
        await assert.rejects(anon(trustSql, [exposure, visitor, 'before', 4]), { code: '42501' });
        await assert.rejects(staff(marketer, trustSql, [exposure, visitor, 'before', 4]), { code: '42501' });
    });

    await t.test('staff see per-variant aggregates only, scoped to their producer', async () => {
        assert.deepEqual(await backend(exposeSql, [exposure, visitor]), [{ recorded: true }]);
        const rows = await staff(marketer, metricsSql, [demoExperiment]);
        assert.equal(rows.length, 3);
        const row = rows.find((item) => item.slot === assigned.slot);
        assert.deepEqual(Object.keys(row).sort(), ['lift_sum', 'lift_sum_squares', 'mean_after', 'mean_before',
            'n_trust', 'slot', 'theme', 'unique_exposed', 'unique_requesting']);
        assert.equal(Number(row.n_trust) - Number(baseline.n_trust), 1);
        assert.equal(Number(row.lift_sum) - Number(baseline.lift_sum), 2);
        assert.equal(Number(row.lift_sum_squares) - Number(baseline.lift_sum_squares), 4);
        assert.equal(Number(row.unique_exposed) - Number(baseline.unique_exposed), 1);
        assert.ok(!JSON.stringify(rows).includes(visitor));
        await assert.rejects(staff(outsider, metricsSql, [demoExperiment]), { code: '42501' });
        await assert.rejects(anon(metricsSql, [demoExperiment]), { code: '42501' });
    });

    await t.test('answers stop when the experiment is no longer active, but replays still succeed', async () => {
        const late = randomUUID();
        const [lateAssignment] = await backend(assignSql, [demoSlug, late]);
        await client.query("update honey.experiments set status = 'closed', closed_at = clock_timestamp() where id = $1", [demoExperiment]);
        await assert.rejects(backend(trustSql, [lateAssignment.exposure_id, late, 'before', 3]), { code: '55000', message: 'active_experiment_required' });
        const [replay] = await backend(trustSql, [exposure, visitor, 'before', 4]);
        assert.equal(replay.result.recorded, true);
    });
});

test('only a recorded scan can leave one fixed-form review per jar, shown as a producer summary', async (t) => {
    const client = await pool.connect();
    await client.query('begin');
    t.after(async () => {
        await client.query('rollback');
        client.release();
    });
    const backend = (query, args) => asRole(client, 'service_role', '', query, args);
    const anon = (query, args) => asRole(client, 'anon', '', query, args);
    const reviewSql = 'select public.honey_record_review($1, $2, $3, $4::smallint, $5::text[]) as reviews';
    const review = async (...args) => (await backend(reviewSql, args))[0].reviews;
    const scan = async () => {
        const id = randomUUID();
        await backend(scanSql, [demoCode, id]);
        return id;
    };
    const [{ passport: before }] = await backend(passportSql, [demoCode]);
    const base = before.reviews;
    const [visitor, other] = [randomUUID(), randomUUID()];
    const scanId = await scan();

    await t.test('nobody can review without a scan or read raw reviews', async () => {
        await assert.rejects(anon(reviewSql, [demoCode, scanId, visitor, 5, []]), { code: '42501' });
        await assert.rejects(backend('select * from honey.tasting_reviews'), { code: '42501' });
        await assert.rejects(review(demoCode, randomUUID(), visitor, 5, []), { code: '22023', message: 'scan_not_found' });
        await assert.rejects(review('0'.repeat(48), scanId, visitor, 5, []), { code: '22023', message: 'scan_not_found' });
    });

    await t.test('ratings are 1-5 with at most three distinct known descriptions', async () => {
        await assert.rejects(review(demoCode, scanId, visitor, 6, []), { code: '22023', message: 'invalid_review' });
        await assert.rejects(review(demoCode, scanId, visitor, 4, ['thick', 'thick']), { code: '22023', message: 'invalid_review' });
        await assert.rejects(review(demoCode, scanId, visitor, 4, ['sweet']), { code: '23514' });
        await assert.rejects(review(demoCode, scanId, visitor, 4, ['thick', 'aroma', 'natural', 'rich_taste']), { code: '23514' });
    });

    await t.test('one review per jar and visitor, replays succeed and changes conflict', async () => {
        const first = await review(demoCode, scanId, visitor, 5, ['thick', 'rich_taste']);
        assert.equal(first.count, base.count + 1);
        assert.deepEqual(await review(demoCode, scanId, visitor, 5, ['rich_taste', 'thick']), first);
        await assert.rejects(review(demoCode, scanId, visitor, 4, ['thick', 'rich_taste']), { code: '22023', message: 'review_conflict' });
        await assert.rejects(review(demoCode, await scan(), visitor, 3, []), { code: '22023', message: 'review_conflict' });
        await assert.rejects(review(demoCode, scanId, other, 5, ['thick', 'rich_taste']), { code: '22023', message: 'review_conflict' });

        const second = await review(demoCode, await scan(), other, 3, ['thick']);
        assert.equal(second.count, base.count + 2);
        const expected = ((base.average ?? 0) * base.count + 8) / (base.count + 2);
        assert.ok(Math.abs(second.average - expected) < 0.01);
        const tags = Object.fromEntries(second.tags.map(({ tag, count }) => [tag, count]));
        const baseTags = Object.fromEntries(base.tags.map(({ tag, count }) => [tag, count]));
        assert.equal(tags.thick, (baseTags.thick ?? 0) + 2);
        assert.equal(tags.rich_taste, (baseTags.rich_taste ?? 0) + 1);
        const [{ passport }] = await backend(passportSql, [demoCode]);
        assert.deepEqual(passport.reviews, second);
    });
});
