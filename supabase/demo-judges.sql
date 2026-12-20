-- Demonstration data for the judging session. Idempotent: safe to run twice.
--
-- SIMULATED. The visitors, trust scores, sample requests and ratings below are generated to make the
-- dashboard and passports non-empty. They are NOT survey or market results and must be presented as
-- simulated. All simulated rows use visitor ids starting with 'd3300000-0000-4000-8000-', which is
-- how the cleanup block at the end finds them.
--
-- Apply to a demo project only, after seed.sql. Needs the seeded producer, batch DEMO-001 and an
-- active experiment.

-- 1. Simulated visitors: 40 per message (A, B, C), each exposed to the message they were assigned.
with exp as (
    select id from honey.experiments
    where producer_id = '10000000-0000-4000-8000-000000000001' and status = 'active'
    order by version desc limit 1
), gen as (
    select v.id as variant_id, v.slot, g,
        ('d3300000-0000-4000-8000-' || lpad((ascii(v.slot) - 64)::text || lpad(g::text, 3, '0'), 12, '0'))::uuid as visitor_id
    from honey.variants v, generate_series(1, 40) g
    where v.experiment_id = (select id from exp)
)
insert into honey.exposures (experiment_id, variant_id, visitor_id, assigned_at, exposed_at)
select (select id from exp), variant_id, visitor_id,
    now() - interval '3 days' + g * interval '7 minutes',
    now() - interval '3 days' + g * interval '7 minutes' + interval '4 seconds'
from gen
on conflict (experiment_id, visitor_id) do nothing;

-- 2. Trust answers (1-7) before and after the message. About 80% answer before; 85% of those after.
--    The lift per message is arbitrary, chosen only so the three messages differ visibly.
insert into honey.trust_responses (exposure_id, before_score, before_at, after_score, after_at)
select e.id, s.before_score, e.exposed_at + interval '1 second',
    case when s.answers_after
        then greatest(1, least(7, s.before_score + s.lift))::smallint end,
    case when s.answers_after then e.exposed_at + interval '40 seconds' end
from honey.exposures e
join honey.variants v on v.id = e.variant_id
cross join lateral (
    select greatest(1, least(7, round(4 + (random() + random() + random() - 1.5) * 2.2)))::smallint as before_score,
        random() < 0.85 as answers_after,
        round((case v.slot when 'A' then 0.2 when 'B' then 0.5 else 0.8 end) + (random() - 0.5) * 2)::int as lift,
        random() < 0.8 as answers
) s
where e.visitor_id::text like 'd3300000-0000-4000-8000-%' and s.answers
on conflict (exposure_id) do nothing;

-- 3. Sample requests (no contact details): about 10% / 15% / 25% of visitors for A / B / C.
insert into honey.sample_requests (exposure_id, request_id, requested_at)
select e.id, gen_random_uuid(), e.exposed_at + interval '2 minutes'
from honey.exposures e
join honey.variants v on v.id = e.variant_id
cross join lateral (select random() as r) draw
where e.visitor_id::text like 'd3300000-0000-4000-8000-%'
    and draw.r < (case v.slot when 'A' then 0.10 when 'B' then 0.15 else 0.25 end)::float8
on conflict (exposure_id) do nothing;

-- 4. Twelve fresh jars for DEMO-001. Jars 1-4 are scanned already (three carry verified ratings);
--    jars 5-12 are untouched, ready for the judges' original-versus-copied-label demonstration.
insert into honey.code_issuances (id, producer_id, batch_id, request_id, quantity)
values ('30000000-0000-4000-8000-0000000000d3', '10000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001', '31000000-0000-4000-8000-0000000000d3', 12)
on conflict (id) do nothing;

insert into honey.package_codes (issuance_id, batch_id, package_number)
select '30000000-0000-4000-8000-0000000000d3', '20000000-0000-4000-8000-000000000001', n
from generate_series(1, 12) n
where not exists (select 1 from honey.package_codes where issuance_id = '30000000-0000-4000-8000-0000000000d3')
on conflict do nothing;

insert into honey.scan_events (package_code_id, scan_id, is_first, scanned_at)
select pc.id, ('d3300000-0000-4000-8000-' || lpad(pc.package_number::text, 12, '0'))::uuid, true,
    now() - interval '2 days' + pc.package_number * interval '1 hour'
from honey.package_codes pc
where pc.issuance_id = '30000000-0000-4000-8000-0000000000d3' and pc.package_number <= 4
on conflict do nothing;

insert into honey.tasting_reviews (package_code_id, scan_id, visitor_id, rating, tags)
select pc.id, ('d3300000-0000-4000-8000-' || lpad(pc.package_number::text, 12, '0'))::uuid,
    ('d3300000-0000-4000-8000-9' || lpad(pc.package_number::text, 11, '0'))::uuid,
    r.rating, r.tags
from honey.package_codes pc
join (values (1, 5, array['rich_taste', 'natural']), (2, 4, array['aroma', 'worth_price']),
    (3, 5, array['rich_taste', 'thick', 'natural'])) as r(n, rating, tags) on r.n = pc.package_number
where pc.issuance_id = '30000000-0000-4000-8000-0000000000d3'
on conflict do nothing;

-- Cleanup (run manually to remove everything above):
--   delete from honey.sample_requests where exposure_id in (select id from honey.exposures where visitor_id::text like 'd3300000-0000-4000-8000-%');
--   delete from honey.trust_responses where exposure_id in (select id from honey.exposures where visitor_id::text like 'd3300000-0000-4000-8000-%');
--   delete from honey.exposures where visitor_id::text like 'd3300000-0000-4000-8000-%';
--   delete from honey.tasting_reviews where visitor_id::text like 'd3300000-0000-4000-8000-%';
--   delete from honey.scan_events where scan_id::text like 'd3300000-0000-4000-8000-%';
--   delete from honey.package_codes where issuance_id = '30000000-0000-4000-8000-0000000000d3';
--   delete from honey.code_issuances where id = '30000000-0000-4000-8000-0000000000d3';
