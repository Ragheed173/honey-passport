create function public.honey_export_codes(p_issuance_id uuid)
returns table (issuance_id uuid, package_number integer, code text)
language plpgsql stable security definer set search_path = ''
as $$
declare
    owner_id uuid;
begin
    select i.producer_id into owner_id from honey.code_issuances i where i.id = p_issuance_id;
    perform honey.require_producer(owner_id);
    return query select c.issuance_id, c.package_number, c.code
    from honey.package_codes c where c.issuance_id = p_issuance_id order by c.package_number;
end;
$$;

create function public.honey_issue_codes(p_batch_id uuid, p_request_id uuid, p_quantity integer)
returns table (issuance_id uuid, package_number integer, code text)
language plpgsql security definer set search_path = ''
as $$
declare
    target honey.batches := honey.lock_batch_for_producer(p_batch_id);
    issuance honey.code_issuances;
begin
    if p_request_id is null or p_quantity is null or p_quantity not between 1 and 500 then
        raise exception using errcode = '22023', message = 'invalid_issuance_request';
    end if;

    select * into issuance from honey.code_issuances i
    where i.producer_id = target.producer_id and i.request_id = p_request_id;
    if not found then
        if target.status = 'archived' then
            raise exception using errcode = '55000', message = 'batch_is_archived';
        end if;
        insert into honey.code_issuances (producer_id, batch_id, request_id, requested_by, quantity)
        values (target.producer_id, p_batch_id, p_request_id, auth.uid(), p_quantity)
        on conflict (producer_id, request_id) do nothing returning * into issuance;
        if found then
            insert into honey.package_codes (issuance_id, batch_id, package_number)
            select issuance.id, p_batch_id, ordinal from generate_series(1, p_quantity) as n(ordinal);
        else
            -- A different batch in this producer may have used the same request ID.
            select * into strict issuance from honey.code_issuances i
            where i.producer_id = target.producer_id and i.request_id = p_request_id;
        end if;
    end if;
    if (issuance.batch_id, issuance.quantity) is distinct from (p_batch_id, p_quantity) then
        raise exception using errcode = '22023', message = 'issuance_request_conflict';
    end if;
    return query select * from public.honey_export_codes(issuance.id);
end;
$$;

create function public.honey_get_passport(p_code text)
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

create function public.honey_record_scan(p_code text, p_scan_id uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
    code_id uuid;
    first_scan boolean;
begin
    if p_scan_id is null then
        raise exception using errcode = '22023', message = 'scan_id_required';
    end if;

    select c.id into code_id from honey.package_codes c
    join honey.batches b on b.id = c.batch_id and b.status = 'published'
    where c.code = p_code
    for share of b for update of c;
    if not found then
        return 'unknown';
    end if;

    select s.is_first into first_scan from honey.scan_events s
    where s.package_code_id = code_id and s.scan_id = p_scan_id;
    if not found then
        select not exists (
            select 1 from honey.scan_events s where s.package_code_id = code_id and s.is_first
        ) into first_scan;
        insert into honey.scan_events (package_code_id, scan_id, is_first)
        values (code_id, p_scan_id, first_scan);
    end if;
    return case when first_scan then 'registered' else 'previously_scanned' end;
end;
$$;

create function public.honey_scan_metrics(p_producer_id uuid, p_since timestamptz)
returns table (first_scans bigint, repeat_scans bigint)
language plpgsql stable security definer set search_path = ''
as $$
begin
    if not honey.has_role(p_producer_id, '{producer,marketing}') then
        raise exception using errcode = '42501', message = 'staff_access_required';
    end if;
    return query
    select count(*) filter (where s.is_first), count(*) filter (where not s.is_first)
    from honey.batches b join honey.package_codes c on c.batch_id = b.id
    join honey.scan_events s on s.package_code_id = c.id
    where b.producer_id = p_producer_id and s.scanned_at >= p_since;
end;
$$;

revoke execute on function
    public.honey_issue_codes(uuid, uuid, integer),
    public.honey_export_codes(uuid),
    public.honey_scan_metrics(uuid, timestamptz)
from public, anon, authenticated, service_role;
grant execute on function
    public.honey_issue_codes(uuid, uuid, integer),
    public.honey_export_codes(uuid),
    public.honey_scan_metrics(uuid, timestamptz)
to authenticated;

revoke execute on function public.honey_get_passport(text), public.honey_record_scan(text, uuid)
from public, anon, authenticated, service_role;
grant execute on function public.honey_get_passport(text), public.honey_record_scan(text, uuid)
to service_role;
