-- Synthetic, reusable profiles only. No real identities, portraits, consent claims or staff credentials.
-- Apply AFTER seed.sql in local/staging. Selection requires a real signed-in producer to confirm
-- the fictional-demo declaration; this file does not silently attach profiles to published batches.
insert into honey.beekeeper_profiles (id, producer_id, display_name, story_ar, locality_ar, is_demo)
values
    ('a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
     'سليم · شخصية خيالية للتجربة',
     'حكاية خيالية للعرض: يرافق سليم خلاياه خلال الموسم، ويروي كيف يهتم بها قبل جمع العسل وتعبئته. هذه القصة توضح شكل بطاقة المربّي ولا تصف شخصاً أو دفعة حقيقية.',
     'فلسطين · منطقة تجريبية', true),
    ('a0000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001',
     'ليلى · شخصية خيالية للتجربة',
     'قصة خيالية للتجربة: تشارك ليلى حكاية العناية بالمنحل والعمل مع العائلة خلال موسم الحصاد. الاسم والقصة للعرض فقط، وليسا بيانات نحّالة حقيقية.',
     null, true)
on conflict (id) do nothing;
