-- Reusable producer profiles; a consent record is an immutable, batch-specific snapshot.
create table honey.beekeeper_profiles (
    id uuid primary key,
    producer_id uuid not null references honey.producers,
    display_name text not null check (char_length(btrim(display_name)) between 1 and 100),
    story_ar text not null check (char_length(btrim(story_ar)) between 1 and 800),
    locality_ar text check (char_length(btrim(locality_ar)) between 1 and 120),
    is_demo boolean not null default false,
    portrait_id uuid,
    revision integer not null default 1 check (revision > 0),
    created_at timestamptz not null default clock_timestamp(),
    updated_at timestamptz not null default clock_timestamp(),
    unique (producer_id, id)
);
create index beekeeper_profiles_by_producer on honey.beekeeper_profiles (producer_id, display_name, id);

create table honey.beekeeper_portraits (
    id uuid primary key,
    producer_id uuid not null,
    profile_id uuid not null,
    content_type text not null check (content_type in ('image/jpeg','image/png','image/webp')),
    object_path text generated always as ('portraits/' || id::text || case content_type
        when 'image/jpeg' then '.jpg' when 'image/png' then '.png' when 'image/webp' then '.webp' end) stored unique not null,
    created_at timestamptz not null default clock_timestamp(),
    foreign key (producer_id, profile_id) references honey.beekeeper_profiles (producer_id, id),
    unique (producer_id, profile_id, id)
);
alter table honey.beekeeper_profiles add constraint beekeeper_portrait_owner
    foreign key (producer_id, id, portrait_id) references honey.beekeeper_portraits (producer_id, profile_id, id);

create table honey.beekeeper_consents (
    id uuid primary key,
    producer_id uuid not null,
    batch_id uuid not null,
    profile_id uuid not null,
    profile_revision integer not null check (profile_revision > 0),
    display_name text not null,
    story_ar text not null,
    locality_ar text,
    is_demo boolean not null,
    portrait_id uuid,
    confirmed_at timestamptz not null default clock_timestamp(),
    confirmed_by uuid references auth.users on delete set null,
    foreign key (producer_id, batch_id) references honey.batches (producer_id, id),
    foreign key (producer_id, profile_id) references honey.beekeeper_profiles (producer_id, id),
    foreign key (producer_id, profile_id, portrait_id) references honey.beekeeper_portraits (producer_id, profile_id, id),
    unique (producer_id, batch_id, id)
);
create index beekeeper_consents_by_profile on honey.beekeeper_consents (profile_id, confirmed_at desc);
create table honey.batch_beekeepers (
    batch_id uuid primary key,
    producer_id uuid not null,
    consent_id uuid not null,
    published_at timestamptz,
    withdrawn_at timestamptz,
    withdrawn_by uuid references auth.users on delete set null,
    foreign key (producer_id, batch_id) references honey.batches (producer_id, id),
    foreign key (producer_id, batch_id, consent_id) references honey.beekeeper_consents (producer_id, batch_id, id),
    check (withdrawn_at is null or (published_at is not null and withdrawn_at >= published_at))
);

alter table honey.beekeeper_profiles enable row level security;
alter table honey.beekeeper_portraits enable row level security;
alter table honey.beekeeper_consents enable row level security;
alter table honey.batch_beekeepers enable row level security;
revoke all on honey.beekeeper_profiles, honey.beekeeper_portraits, honey.beekeeper_consents, honey.batch_beekeepers
    from public, anon, authenticated, service_role;
grant select on honey.beekeeper_profiles, honey.beekeeper_portraits, honey.beekeeper_consents, honey.batch_beekeepers to authenticated;
create policy beekeepers_owner_read on honey.beekeeper_profiles for select to authenticated
    using (honey.has_role(producer_id, '{producer}'));
create policy portraits_owner_read on honey.beekeeper_portraits for select to authenticated
    using (honey.has_role(producer_id, '{producer}'));
create policy consents_owner_read on honey.beekeeper_consents for select to authenticated
    using (honey.has_role(producer_id, '{producer}'));
create policy batch_beekeepers_owner_read on honey.batch_beekeepers for select to authenticated
    using (honey.has_role(producer_id, '{producer}'));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('honey-portraits', 'honey-portraits', false, 5242880, array['image/jpeg','image/png','image/webp']);
create function honey.can_access_portrait(p_path text)
returns boolean language sql stable security definer set search_path = '' as $$
    select exists (select 1 from honey.beekeeper_portraits
        where object_path = p_path and honey.has_role(producer_id, '{producer}'));
$$;
-- No UPDATE/DELETE: old snapshots must never acquire a replacement image at the same path.
create policy honey_portrait_read on storage.objects for select to authenticated
    using (bucket_id = 'honey-portraits' and honey.can_access_portrait(name));
create policy honey_portrait_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'honey-portraits' and honey.can_access_portrait(name));

create function public.honey_staff_beekeepers(p_producer_id uuid)
returns setof honey.beekeeper_profiles language plpgsql stable security definer set search_path = '' as $$
begin
    perform honey.require_producer(p_producer_id);
    return query select * from honey.beekeeper_profiles where producer_id = p_producer_id order by display_name, id;
end;
$$;
create function public.honey_save_beekeeper(p_producer_id uuid, p_profile_id uuid,
    p_expected_revision integer, p_display_name text, p_story_ar text, p_locality_ar text,
    p_is_demo boolean, p_portrait_id uuid)
returns honey.beekeeper_profiles language plpgsql security definer set search_path = '' as $$
declare target honey.beekeeper_profiles;
begin
    perform honey.require_producer(p_producer_id);
    if p_expected_revision is null or p_expected_revision < 0 then
        raise exception using errcode = '22023', message = 'invalid_revision';
    end if;
    -- Serialize creation/retries for a client-generated profile ID, too.
    perform pg_advisory_xact_lock(hashtextextended(p_profile_id::text, 17));
    select * into target from honey.beekeeper_profiles where id = p_profile_id for update;
    if found and target.producer_id <> p_producer_id then
        raise exception using errcode = '42501', message = 'producer_access_required';
    end if;
    if p_portrait_id is not null and not exists (select 1 from honey.beekeeper_portraits a
        join storage.objects o on o.bucket_id = 'honey-portraits' and o.name = a.object_path
        where a.id = p_portrait_id and a.producer_id = p_producer_id and a.profile_id = p_profile_id) then
        raise exception using errcode = '22023', message = 'portrait_not_ready';
    end if;
    if target.id is null then
        if p_expected_revision <> 0 then raise exception using errcode = '55000', message = 'revision_conflict'; end if;
        insert into honey.beekeeper_profiles (id, producer_id, display_name, story_ar, locality_ar, is_demo, portrait_id)
        values (p_profile_id, p_producer_id, btrim(p_display_name), btrim(p_story_ar), nullif(btrim(p_locality_ar),''), p_is_demo, p_portrait_id)
        returning * into target;
    elsif (target.display_name, target.story_ar, target.locality_ar, target.is_demo, target.portrait_id)
        is not distinct from (btrim(p_display_name), btrim(p_story_ar), nullif(btrim(p_locality_ar),''), p_is_demo, p_portrait_id)
        and target.revision in (p_expected_revision, p_expected_revision + 1) then
        return target; -- A lost response with unchanged input is safe to retry.
    else
        if target.revision <> p_expected_revision then raise exception using errcode = '55000', message = 'revision_conflict'; end if;
        update honey.beekeeper_profiles set display_name = btrim(p_display_name), story_ar = btrim(p_story_ar),
            locality_ar = nullif(btrim(p_locality_ar),''), is_demo = p_is_demo, portrait_id = p_portrait_id,
            revision = revision + 1, updated_at = clock_timestamp()
        where id = p_profile_id returning * into target;
    end if;
    return target;
end;
$$;
create function public.honey_prepare_portrait(p_profile_id uuid, p_portrait_id uuid, p_content_type text)
returns honey.beekeeper_portraits language plpgsql security definer set search_path = '' as $$
declare owner_id uuid; target honey.beekeeper_portraits;
begin
    select producer_id into owner_id from honey.beekeeper_profiles where id = p_profile_id;
    perform honey.require_producer(owner_id);
    insert into honey.beekeeper_portraits (id, producer_id, profile_id, content_type)
    values (p_portrait_id, owner_id, p_profile_id, p_content_type) on conflict (id) do nothing;
    select * into strict target from honey.beekeeper_portraits where id = p_portrait_id;
    if (target.profile_id, target.content_type) is distinct from (p_profile_id, p_content_type) then
        raise exception using errcode = '55000', message = 'portrait_retry_conflict';
    end if;
    return target;
end;
$$;
create function public.honey_staff_portrait(p_profile_id uuid, p_portrait_id uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare owner_id uuid; result text;
begin
    select producer_id into owner_id from honey.beekeeper_profiles where id = p_profile_id;
    perform honey.require_producer(owner_id);
    select object_path into result from honey.beekeeper_portraits
    where profile_id = p_profile_id and id = p_portrait_id;
    return result;
end;
$$;

create function honey.beekeeper_card(p_consent_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
    select jsonb_build_object('display_name', c.display_name, 'story_ar', c.story_ar,
        'locality_ar', c.locality_ar, 'is_demo', c.is_demo, 'source', 'producer',
        'portrait_path', a.object_path)
    from honey.beekeeper_consents c left join honey.beekeeper_portraits a on a.id = c.portrait_id
    where c.id = p_consent_id;
$$;
create function public.honey_staff_batch_beekeeper(p_batch_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare owner_id uuid; result jsonb;
begin
    select producer_id into owner_id from honey.batches where id = p_batch_id;
    perform honey.require_producer(owner_id);
    select jsonb_build_object('state', case when bb.withdrawn_at is not null then 'withdrawn'
        when bb.published_at is not null then 'published' else 'draft' end,
        'selection_id', c.id, 'profile_id', c.profile_id, 'profile_revision', c.profile_revision,
        'card', honey.beekeeper_card(c.id)) into result
    from honey.batch_beekeepers bb join honey.beekeeper_consents c on c.id = bb.consent_id
    where bb.batch_id = p_batch_id;
    return coalesce(result, '{"state":"none"}'::jsonb);
end;
$$;
create function public.honey_select_beekeeper(p_batch_id uuid, p_profile_id uuid,
    p_expected_revision integer, p_selection_id uuid, p_consent_confirmed boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare target honey.batches := honey.lock_batch_for_producer(p_batch_id);
    profile honey.beekeeper_profiles; approved honey.beekeeper_consents;
begin
    if target.status <> 'draft' then raise exception using errcode = '55000', message = 'batch_is_not_draft'; end if;
    if p_profile_id is null then
        delete from honey.batch_beekeepers where batch_id = p_batch_id;
        return '{"state":"none"}'::jsonb;
    end if;
    if p_consent_confirmed is distinct from true or p_selection_id is null then
        raise exception using errcode = '22023', message = 'beekeeper_consent_required';
    end if;
    select * into profile from honey.beekeeper_profiles
        where id = p_profile_id and producer_id = target.producer_id for share;
    if not found then raise exception using errcode = '42501', message = 'producer_access_required'; end if;
    select * into approved from honey.beekeeper_consents where id = p_selection_id;
    if found then
        if (approved.batch_id, approved.profile_id, approved.profile_revision)
            is distinct from (p_batch_id, p_profile_id, p_expected_revision)
            or not exists (select 1 from honey.batch_beekeepers where batch_id = p_batch_id and consent_id = p_selection_id) then
            raise exception using errcode = '55000', message = 'selection_retry_conflict';
        end if;
        return public.honey_staff_batch_beekeeper(p_batch_id);
    end if;
    if profile.revision is distinct from p_expected_revision then
        raise exception using errcode = '55000', message = 'revision_conflict';
    end if;
    insert into honey.beekeeper_consents (id, producer_id, batch_id, profile_id, profile_revision,
        display_name, story_ar, locality_ar, is_demo, portrait_id, confirmed_by)
    values (p_selection_id, target.producer_id, p_batch_id, profile.id, profile.revision,
        profile.display_name, profile.story_ar, profile.locality_ar, profile.is_demo, profile.portrait_id, auth.uid());
    insert into honey.batch_beekeepers (batch_id, producer_id, consent_id)
    values (p_batch_id, target.producer_id, p_selection_id)
    on conflict (batch_id) do update set consent_id = excluded.consent_id;
    return public.honey_staff_batch_beekeeper(p_batch_id);
end;
$$;

-- Runs inside the existing publication transaction, including legacy Android publication.
create function honey.publish_beekeeper_snapshot()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    if old.status = 'draft' and new.status = 'published' then
        if exists (select 1 from honey.batch_beekeepers bb
            join honey.beekeeper_consents c on c.id = bb.consent_id
            join honey.beekeeper_portraits a on a.id = c.portrait_id
            where bb.batch_id = new.id and not exists (select 1 from storage.objects o
                where o.bucket_id = 'honey-portraits' and o.name = a.object_path)) then
            raise exception using errcode = '55000', message = 'portrait_not_ready';
        end if;
        update honey.batch_beekeepers set published_at = new.published_at where batch_id = new.id;
    end if;
    return new;
end;
$$;
create trigger publish_beekeeper_snapshot after update of status on honey.batches
    for each row execute function honey.publish_beekeeper_snapshot();

-- The web preview carries its selection ID. A different tab cannot replace it unnoticed.
-- Legacy clients still call honey_publish_batch with its unchanged signature.
create function public.honey_publish_batch_reviewed(p_batch_id uuid, p_attachment_ids uuid[], p_selection_id uuid)
returns honey.batches language plpgsql security definer set search_path = '' as $$
declare target honey.batches := honey.lock_batch_for_producer(p_batch_id); selected uuid;
begin
    select consent_id into selected from honey.batch_beekeepers where batch_id = p_batch_id;
    if selected is distinct from p_selection_id then
        raise exception using errcode = '55000', message = 'beekeeper_selection_changed';
    end if;
    return public.honey_publish_batch(p_batch_id, p_attachment_ids);
end;
$$;

create function public.honey_withdraw_beekeeper(p_batch_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare target honey.batches := honey.lock_batch_for_producer(p_batch_id);
begin
    if target.status = 'draft' then raise exception using errcode = '55000', message = 'batch_is_not_published'; end if;
    update honey.batch_beekeepers set withdrawn_at = clock_timestamp(), withdrawn_by = auth.uid()
    where batch_id = p_batch_id and withdrawn_at is null;
    return public.honey_staff_batch_beekeeper(p_batch_id);
end;
$$;
create function public.honey_get_beekeeper(p_code text)
returns jsonb language sql stable security definer set search_path = '' as $$
    select honey.beekeeper_card(bb.consent_id)
    from honey.package_codes c join honey.batches b on b.id = c.batch_id and b.status = 'published'
    join honey.batch_beekeepers bb on bb.batch_id = b.id
    where c.code = p_code and bb.published_at is not null and bb.withdrawn_at is null;
$$;

revoke execute on function honey.can_access_portrait(text), honey.beekeeper_card(uuid), honey.publish_beekeeper_snapshot()
    from public, anon, authenticated, service_role;
grant execute on function honey.can_access_portrait(text) to authenticated;
revoke execute on function public.honey_staff_beekeepers(uuid),
    public.honey_save_beekeeper(uuid,uuid,integer,text,text,text,boolean,uuid),
    public.honey_prepare_portrait(uuid,uuid,text), public.honey_staff_portrait(uuid,uuid),
    public.honey_staff_batch_beekeeper(uuid), public.honey_select_beekeeper(uuid,uuid,integer,uuid,boolean),
    public.honey_withdraw_beekeeper(uuid), public.honey_publish_batch_reviewed(uuid,uuid[],uuid), public.honey_get_beekeeper(text)
    from public, anon, authenticated, service_role;
grant execute on function public.honey_staff_beekeepers(uuid),
    public.honey_save_beekeeper(uuid,uuid,integer,text,text,text,boolean,uuid),
    public.honey_prepare_portrait(uuid,uuid,text), public.honey_staff_portrait(uuid,uuid),
    public.honey_staff_batch_beekeeper(uuid), public.honey_select_beekeeper(uuid,uuid,integer,uuid,boolean),
    public.honey_withdraw_beekeeper(uuid), public.honey_publish_batch_reviewed(uuid,uuid[],uuid) to authenticated;
grant execute on function public.honey_get_beekeeper(text) to service_role;
