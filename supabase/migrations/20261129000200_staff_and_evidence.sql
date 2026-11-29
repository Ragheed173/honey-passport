create function honey.has_role(p_producer_id uuid, p_roles honey.staff_role[])
returns boolean
language sql stable security definer set search_path = ''
as $$
    select exists (
        select 1 from honey.staff_memberships
        where producer_id = p_producer_id and user_id = (select auth.uid())
            and role = any(p_roles)
    );
$$;

create function honey.require_producer(p_producer_id uuid)
returns void
language plpgsql stable set search_path = ''
as $$
begin
    if not honey.has_role(p_producer_id, '{producer}') then
        raise exception using errcode = '42501', message = 'producer_access_required';
    end if;
end;
$$;

grant usage on schema honey to authenticated;
grant select on honey.producers, honey.staff_memberships, honey.batches, honey.batch_attachments
    to authenticated;

create policy membership_read_self on honey.staff_memberships for select to authenticated
using (user_id = (select auth.uid()));

create policy producer_read_staff on honey.producers for select to authenticated
using (honey.has_role(id, '{producer,marketing}'));

create policy batches_read_staff on honey.batches for select to authenticated
using (honey.has_role(producer_id, '{producer}')
    or (status = 'published' and honey.has_role(producer_id, '{marketing}')));

create policy attachments_read_producer on honey.batch_attachments for select to authenticated
using (honey.has_role(producer_id, '{producer}'));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('honey-evidence', 'honey-evidence', false, 10485760,
    array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

create function honey.can_access_evidence(p_path text, p_upload boolean)
returns boolean
language sql stable security definer set search_path = ''
as $$
    select exists (
        select 1 from honey.batch_attachments a
        join honey.batches b on b.id = a.batch_id
        where a.object_path = p_path and honey.has_role(a.producer_id, '{producer}')
            and (not p_upload or b.status = 'draft')
    );
$$;

create policy honey_evidence_read on storage.objects for select to authenticated
using (bucket_id = 'honey-evidence' and honey.can_access_evidence(name, false));

create policy honey_evidence_upload on storage.objects for insert to authenticated
with check (bucket_id = 'honey-evidence' and honey.can_access_evidence(name, true));

create function public.honey_staff_producers()
returns setof honey.producers
language sql stable security invoker set search_path = ''
as $$
    select * from honey.producers order by name_ar, id;
$$;

create function public.honey_staff_batches(p_producer_id uuid, p_limit integer default 50,
    p_before_updated_at timestamptz default null, p_before_id uuid default null)
returns setof honey.batches
language sql stable security invoker set search_path = ''
as $$
    select * from honey.batches
    where producer_id = p_producer_id
        and (p_before_updated_at is null or (updated_at, id) < (p_before_updated_at, p_before_id))
    order by updated_at desc, id desc
    limit greatest(1, least(p_limit, 100));
$$;

create function public.honey_staff_attachments(p_batch_id uuid)
returns setof honey.batch_attachments
language sql stable security invoker set search_path = ''
as $$
    select * from honey.batch_attachments where batch_id = p_batch_id order by created_at, id;
$$;

create function public.honey_create_batch(p_producer_id uuid, p_batch_number text,
    p_product_name_ar text, p_origin_ar text, p_harvested_on date default null,
    p_packed_on date default null, p_public_notes_ar text default null)
returns honey.batches
language plpgsql security definer set search_path = ''
as $$
declare
    result honey.batches;
begin
    perform honey.require_producer(p_producer_id);
    insert into honey.batches (producer_id, batch_number, product_name_ar, origin_ar,
        harvested_on, packed_on, public_notes_ar)
    values (p_producer_id, btrim(p_batch_number), btrim(p_product_name_ar), btrim(p_origin_ar),
        p_harvested_on, p_packed_on, p_public_notes_ar)
    returning * into result;
    return result;
end;
$$;

create function honey.lock_batch_for_producer(p_batch_id uuid)
returns honey.batches
language plpgsql set search_path = ''
as $$
declare
    target honey.batches;
begin
    select * into target from honey.batches b
    where b.id = p_batch_id and honey.has_role(b.producer_id, '{producer}')
    for update;
    if not found then
        raise exception using errcode = '42501', message = 'producer_access_required';
    end if;
    return target;
end;
$$;

create function public.honey_update_draft(p_batch_id uuid, p_batch_number text,
    p_product_name_ar text, p_origin_ar text, p_harvested_on date default null,
    p_packed_on date default null, p_public_notes_ar text default null)
returns honey.batches
language plpgsql security definer set search_path = ''
as $$
declare
    target honey.batches := honey.lock_batch_for_producer(p_batch_id);
begin
    if target.status <> 'draft' then
        raise exception using errcode = '55000', message = 'batch_is_not_draft';
    end if;
    update honey.batches set batch_number = btrim(p_batch_number),
        product_name_ar = btrim(p_product_name_ar), origin_ar = btrim(p_origin_ar),
        harvested_on = p_harvested_on, packed_on = p_packed_on, public_notes_ar = p_public_notes_ar,
        updated_at = clock_timestamp()
    where id = p_batch_id returning * into target;
    return target;
end;
$$;

create function public.honey_prepare_attachment(p_batch_id uuid, p_attachment_id uuid,
    p_kind honey.attachment_kind, p_content_type text)
returns honey.batch_attachments
language plpgsql security definer set search_path = ''
as $$
declare
    target honey.batches := honey.lock_batch_for_producer(p_batch_id);
    attachment honey.batch_attachments;
begin
    select * into attachment from honey.batch_attachments where id = p_attachment_id;
    if found then
        if (attachment.batch_id, attachment.kind, attachment.content_type)
            is distinct from (p_batch_id, p_kind, p_content_type) then
            raise exception using errcode = '22023', message = 'attachment_id_conflict';
        end if;
        return attachment;
    end if;
    if target.status <> 'draft' then
        raise exception using errcode = '55000', message = 'batch_is_not_draft';
    end if;
    insert into honey.batch_attachments (id, producer_id, batch_id, kind, content_type)
    values (p_attachment_id, target.producer_id, p_batch_id, p_kind, p_content_type)
    returning * into attachment;
    return attachment;
end;
$$;

create function public.honey_publish_batch(p_batch_id uuid, p_attachment_ids uuid[] default '{}')
returns honey.batches
language plpgsql security definer set search_path = ''
as $$
declare
    target honey.batches := honey.lock_batch_for_producer(p_batch_id);
    selected_ids uuid[];
    ready_count integer;
    report_count integer;
    published_time timestamptz := clock_timestamp();
begin
    if p_attachment_ids is null or array_position(p_attachment_ids, null) is not null then
        raise exception using errcode = '22023', message = 'invalid_attachment_selection';
    end if;
    select coalesce(array_agg(distinct id order by id), '{}') into selected_ids
    from unnest(p_attachment_ids) as item(id);

    if target.status = 'published' then
        if selected_ids = (select coalesce(array_agg(id order by id), '{}')
            from honey.batch_attachments where batch_id = p_batch_id and published_at is not null) then
            return target;
        end if;
        raise exception using errcode = '22023', message = 'published_attachment_selection_differs';
    end if;
    if target.status <> 'draft' then
        raise exception using errcode = '55000', message = 'batch_is_not_draft';
    end if;

    select count(*), count(*) filter (where a.kind = 'lab_report') into ready_count, report_count
    from honey.batch_attachments a
    join storage.objects o on o.bucket_id = 'honey-evidence' and o.name = a.object_path
    where a.batch_id = p_batch_id and a.id = any(selected_ids);
    if ready_count <> cardinality(selected_ids) or report_count > 1 then
        raise exception using errcode = '22023', message = 'invalid_or_unuploaded_attachments';
    end if;

    update honey.batch_attachments set published_at = published_time
    where batch_id = p_batch_id and id = any(selected_ids);
    update honey.batches set status = 'published', published_at = published_time, updated_at = published_time
    where id = p_batch_id returning * into target;
    return target;
end;
$$;

create function public.honey_archive_batch(p_batch_id uuid)
returns honey.batches
language plpgsql security definer set search_path = ''
as $$
declare
    target honey.batches := honey.lock_batch_for_producer(p_batch_id);
    archived_time timestamptz := clock_timestamp();
begin
    if target.status = 'archived' then
        return target;
    end if;
    if target.status <> 'published' then
        raise exception using errcode = '55000', message = 'batch_is_not_published';
    end if;
    update honey.batches set status = 'archived', archived_at = archived_time, updated_at = archived_time
    where id = p_batch_id returning * into target;
    return target;
end;
$$;

revoke execute on all functions in schema honey from public, anon, authenticated, service_role;
grant execute on function honey.has_role(uuid, honey.staff_role[]),
    honey.can_access_evidence(text, boolean) to authenticated;

revoke execute on function
    public.honey_staff_producers(),
    public.honey_staff_batches(uuid, integer, timestamptz, uuid),
    public.honey_staff_attachments(uuid),
    public.honey_create_batch(uuid, text, text, text, date, date, text),
    public.honey_update_draft(uuid, text, text, text, date, date, text),
    public.honey_prepare_attachment(uuid, uuid, honey.attachment_kind, text),
    public.honey_publish_batch(uuid, uuid[]),
    public.honey_archive_batch(uuid)
from public, anon, authenticated, service_role;
grant execute on function
    public.honey_staff_producers(),
    public.honey_staff_batches(uuid, integer, timestamptz, uuid),
    public.honey_staff_attachments(uuid),
    public.honey_create_batch(uuid, text, text, text, date, date, text),
    public.honey_update_draft(uuid, text, text, text, date, date, text),
    public.honey_prepare_attachment(uuid, uuid, honey.attachment_kind, text),
    public.honey_publish_batch(uuid, uuid[]),
    public.honey_archive_batch(uuid)
to authenticated;
