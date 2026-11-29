-- Local development only. No staff accounts, contact information, or real laboratory evidence.
insert into honey.producers (id, slug, name_ar, name_en)
values ('10000000-0000-4000-8000-000000000001', 'naba-al-safa-demo',
    'نبع الصفا للتجربة', 'Naba Al-Safa (demo)')
on conflict (id) do nothing;

insert into honey.batches (id, producer_id, batch_number, product_name_ar, origin_ar,
    harvested_on, packed_on, public_notes_ar, status, published_at)
values
    ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
        'DEMO-001', 'عسل السدر الفلسطيني', 'فلسطين', '2026-09-01', '2026-09-14',
        'بيانات تجريبية للعرض', 'published', now()),
    ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001',
        'DEMO-DRAFT', 'عسل السدر الفلسطيني', 'فلسطين', null, null,
        'دفعة مسودة للتجربة', 'draft', null)
on conflict (id) do nothing;

insert into honey.code_issuances (id, producer_id, batch_id, request_id, quantity)
values ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001', '31000000-0000-4000-8000-000000000001', 1)
on conflict (id) do nothing;

insert into honey.package_codes (id, issuance_id, batch_id, package_number, code)
values ('32000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001', 1, repeat('de', 24))
on conflict (id) do nothing;

insert into honey.experiments (id, producer_id, version)
values ('40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 1)
on conflict (id) do nothing;

insert into honey.variants (experiment_id, slot, theme, headline_ar, body_ar)
select e.id, v.slot, v.theme::honey.variant_theme, v.headline_ar, v.body_ar
from honey.experiments e cross join (values
    ('A', 'origin', 'تجريبي · عسل سدر من فلسطين', 'تعرّف على منشأ عسل السدر من نبع الصفا.'),
    ('B', 'lab_report', 'تجريبي · اطّلع على بيانات الفحص', 'استكشف كيف يعرض الجواز تقرير فحص الدفعة.'),
    ('C', 'tasting', 'تجريبي · جرّب طعم عسل السدر', 'اطلب عيّنة لتتعرّف على طعم عسل السدر.')
) as v(slot, theme, headline_ar, body_ar)
where e.id = '40000000-0000-4000-8000-000000000001' and e.status = 'draft'
on conflict (experiment_id, slot) do nothing;

select public.honey_activate_experiment(id) from honey.experiments
where id = '40000000-0000-4000-8000-000000000001' and status = 'draft';
