-- Show consumers how often a package code has been verified, so a copied label
-- reveals itself: one sealed jar is rarely scanned many times.
-- Only a count and the first day are exposed. Scan IDs and times stay private.

create function honey.scan_summary(p_code_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
    select jsonb_build_object(
        'count', count(*),
        'first_on', ((min(s.scanned_at) at time zone 'Asia/Qatar')::date)::text
    )
    from honey.scan_events s
    where s.package_code_id = p_code_id;
$$;

create function public.honey_scan_summary(p_code text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
    select honey.scan_summary(c.id)
    from honey.package_codes c
    join honey.batches b on b.id = c.batch_id and b.status = 'published'
    where c.code = p_code;
$$;

create or replace function public.honey_get_passport(p_code text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
    select coalesce((
        select jsonb_build_object(
            'status', case when exists (
                select 1 from honey.scan_events s where s.package_code_id = c.id and s.is_first
            ) then 'previously_scanned' else 'registered' end,
            'producer', jsonb_build_object('name_ar', p.name_ar, 'name_en', p.name_en),
            'batch', jsonb_build_object(
                'number', b.batch_number, 'product_name_ar', b.product_name_ar,
                'origin_ar', b.origin_ar, 'harvested_on', b.harvested_on,
                'packed_on', b.packed_on, 'notes_ar', b.public_notes_ar
            ),
            'scans', honey.scan_summary(c.id),
            'attachments', coalesce((
                select jsonb_agg(jsonb_build_object(
                    'kind', a.kind, 'content_type', a.content_type, 'object_path', a.object_path
                ) order by a.kind, a.created_at, a.id)
                from honey.batch_attachments a
                join storage.objects o on o.bucket_id = 'honey-evidence' and o.name = a.object_path
                where a.batch_id = b.id and a.published_at is not null
            ), '[]'::jsonb)
        )
        from honey.package_codes c
        join honey.batches b on b.id = c.batch_id and b.status = 'published'
        join honey.producers p on p.id = b.producer_id
        where c.code = p_code
    ), '{"status":"unknown"}'::jsonb);
$$;

revoke execute on function honey.scan_summary(uuid) from public, anon, authenticated, service_role;
revoke execute on function public.honey_scan_summary(text) from public, anon, authenticated, service_role;
grant execute on function public.honey_scan_summary(text) to service_role;
