create function honey.enforce_experiment_lifecycle()
returns trigger
language plpgsql set search_path = ''
as $$
begin
    if tg_op = 'INSERT' then
        if new.status <> 'draft' then
            raise exception using errcode = '55000', message = 'experiment_must_start_as_draft';
        end if;
        return new;
    end if;
    if (new.id, new.producer_id, new.version, new.created_at)
        is distinct from (old.id, old.producer_id, old.version, old.created_at) then
        raise exception using errcode = '55000', message = 'experiment_identity_is_immutable';
    end if;
    if old.status = 'draft' and new.status = 'active' then
        if (select count(*) from honey.variants where experiment_id = new.id) <> 3 then
            raise exception using errcode = '55000', message = 'experiment_requires_three_variants';
        end if;
    elsif old.status = 'active' and new.status = 'closed' then
        if new.started_at is distinct from old.started_at then
            raise exception using errcode = '55000', message = 'experiment_start_is_immutable';
        end if;
    else
        raise exception using errcode = '55000', message = 'invalid_experiment_transition';
    end if;
    return new;
end;
$$;

create trigger experiment_lifecycle before insert or update on honey.experiments
for each row execute function honey.enforce_experiment_lifecycle();

create function honey.guard_variant_version()
returns trigger
language plpgsql set search_path = ''
as $$
declare
    target_id uuid;
    experiment_status honey.experiment_status;
begin
    if tg_op = 'UPDATE' and (new.experiment_id, new.id) is distinct from (old.experiment_id, old.id) then
        raise exception using errcode = '55000', message = 'variant_identity_is_immutable';
    end if;
    target_id := case when tg_op = 'DELETE' then old.experiment_id else new.experiment_id end;
    select status into experiment_status from honey.experiments where id = target_id for update;
    if experiment_status is distinct from 'draft' then
        raise exception using errcode = '55000', message = 'variant_copy_is_frozen';
    end if;
    if tg_op = 'DELETE' then
        return old;
    end if;
    return new;
end;
$$;

create trigger variant_version_guard before insert or update or delete on honey.variants
for each row execute function honey.guard_variant_version();

create function public.honey_activate_experiment(p_experiment_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
    owner_id uuid;
    current_status honey.experiment_status;
    switch_time timestamptz;
begin
    select e.producer_id into owner_id from honey.experiments e where e.id = p_experiment_id;
    if not found then
        raise exception using errcode = '22023', message = 'experiment_not_found';
    end if;
    perform 1 from honey.producers where id = owner_id for update;
    select status into current_status from honey.experiments where id = p_experiment_id for update;
    if current_status = 'active' then
        return;
    end if;
    if current_status is distinct from 'draft' then
        raise exception using errcode = '55000', message = 'experiment_is_not_draft';
    end if;

    -- Drain in-flight requests against the previous version before changing the clock boundary.
    perform 1 from honey.experiments where producer_id = owner_id and status = 'active' for update;
    switch_time := clock_timestamp();
    update honey.experiments set status = 'closed', closed_at = switch_time
    where producer_id = owner_id and status = 'active';
    update honey.experiments set status = 'active', started_at = switch_time where id = p_experiment_id;
end;
$$;

create function public.honey_assign_variant(p_producer_slug text, p_visitor_id uuid)
returns table (exposure_id uuid, experiment_id uuid, version integer, slot text,
    theme honey.variant_theme, headline_ar text, body_ar text)
language plpgsql security definer set search_path = ''
as $$
declare
    target honey.experiments;
begin
    if p_visitor_id is null then
        raise exception using errcode = '22023', message = 'visitor_id_required';
    end if;
    -- Serialize experiment selection with activation, so rollover never yields a false empty result.
    perform 1 from honey.producers where slug = p_producer_slug for share;
    select e.* into target from honey.experiments e join honey.producers p on p.id = e.producer_id
    where p.slug = p_producer_slug and e.status = 'active' for share of e;
    if not found then
        return;
    end if;

    if not exists (select 1 from honey.exposures x where x.experiment_id = target.id
        and x.visitor_id = p_visitor_id) then
        insert into honey.exposures (experiment_id, variant_id, visitor_id)
        select target.id, v.id, p_visitor_id from honey.variants v
        where v.experiment_id = target.id order by random() limit 1
        on conflict on constraint exposures_one_assignment_per_visitor do nothing;
    end if;

    return query
    select x.id, target.id, target.version, v.slot, v.theme, v.headline_ar, v.body_ar
    from honey.exposures x join honey.variants v on v.id = x.variant_id
    where x.experiment_id = target.id and x.visitor_id = p_visitor_id;
end;
$$;

create function public.honey_record_exposure(p_exposure_id uuid, p_visitor_id uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
    exposure honey.exposures;
    experiment_status honey.experiment_status;
begin
    select e.status into experiment_status from honey.experiments e
    join honey.exposures x on x.experiment_id = e.id
    where x.id = p_exposure_id and x.visitor_id = p_visitor_id for share of e;
    if not found then
        return false;
    end if;
    select * into strict exposure from honey.exposures where id = p_exposure_id for update;
    if exposure.exposed_at is not null then
        return true;
    end if;
    if experiment_status <> 'active' then
        return false;
    end if;
    update honey.exposures set exposed_at = clock_timestamp() where id = p_exposure_id;
    return true;
end;
$$;

create function public.honey_submit_sample(p_exposure_id uuid, p_visitor_id uuid, p_request_id uuid,
    p_full_name text, p_contact_channel honey.contact_channel, p_contact_value text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
    exposure honey.exposures;
    experiment_status honey.experiment_status;
    submission honey.sample_requests;
    contact honey.sample_contacts;
    clean_name text := btrim(p_full_name);
    clean_contact text := btrim(p_contact_value);
begin
    if p_request_id is null or clean_name is null or p_contact_channel is null or clean_contact is null then
        raise exception using errcode = '22023', message = 'sample_fields_required';
    end if;
    select e.status into experiment_status from honey.experiments e
    join honey.exposures x on x.experiment_id = e.id
    where x.id = p_exposure_id and x.visitor_id = p_visitor_id for share of e;
    if not found then
        raise exception using errcode = '22023', message = 'exposure_not_found';
    end if;

    select * into strict exposure from honey.exposures where id = p_exposure_id for update;
    select * into submission from honey.sample_requests where exposure_id = exposure.id;
    if found then
        if submission.request_id <> p_request_id then
            raise exception using errcode = '23505', message = 'sample_already_requested';
        end if;
        select * into contact from honey.sample_contacts where request_id = submission.id;
        if (contact.full_name, contact.contact_channel, contact.contact_value)
            is distinct from (clean_name, p_contact_channel, clean_contact) then
            raise exception using errcode = '22023', message = 'sample_request_conflict';
        end if;
        return submission.id;
    end if;

    if experiment_status <> 'active' or exposure.exposed_at is null then
        raise exception using errcode = '55000', message = 'active_exposure_required';
    end if;
    insert into honey.sample_requests (exposure_id, request_id)
    values (exposure.id, p_request_id) returning * into submission;
    insert into honey.sample_contacts (request_id, full_name, contact_channel, contact_value)
    values (submission.id, clean_name, p_contact_channel, clean_contact);
    return submission.id;
end;
$$;

create function public.honey_staff_experiments(p_producer_id uuid)
returns table (id uuid, version integer, status honey.experiment_status,
    started_at timestamptz, closed_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
    if not honey.has_role(p_producer_id, '{producer,marketing}') then
        raise exception using errcode = '42501', message = 'staff_access_required';
    end if;
    return query select e.id, e.version, e.status, e.started_at, e.closed_at
    from honey.experiments e where e.producer_id = p_producer_id order by e.version desc;
end;
$$;

create function public.honey_experiment_metrics(p_experiment_id uuid)
returns table (slot text, theme honey.variant_theme, unique_exposed bigint,
    unique_requesting bigint, conversion_rate numeric)
language plpgsql stable security definer set search_path = ''
as $$
declare
    owner_id uuid;
begin
    select e.producer_id into owner_id from honey.experiments e where e.id = p_experiment_id;
    if not honey.has_role(owner_id, '{producer,marketing}') then
        raise exception using errcode = '42501', message = 'staff_access_required';
    end if;
    return query
    select v.slot, v.theme, count(x.id), count(r.id),
        count(r.id)::numeric / nullif(count(x.id), 0)
    from honey.variants v
    left join honey.exposures x on x.experiment_id = v.experiment_id and x.variant_id = v.id
        and x.exposed_at is not null
    left join honey.sample_requests r on r.exposure_id = x.id
    where v.experiment_id = p_experiment_id group by v.slot, v.theme order by v.slot;
end;
$$;

revoke execute on function honey.enforce_experiment_lifecycle(), honey.guard_variant_version()
from public, anon, authenticated, service_role;

revoke execute on function
    public.honey_activate_experiment(uuid),
    public.honey_assign_variant(text, uuid),
    public.honey_record_exposure(uuid, uuid),
    public.honey_submit_sample(uuid, uuid, uuid, text, honey.contact_channel, text)
from public, anon, authenticated, service_role;
grant execute on function
    public.honey_activate_experiment(uuid),
    public.honey_assign_variant(text, uuid),
    public.honey_record_exposure(uuid, uuid),
    public.honey_submit_sample(uuid, uuid, uuid, text, honey.contact_channel, text)
to service_role;

revoke execute on function public.honey_staff_experiments(uuid), public.honey_experiment_metrics(uuid)
from public, anon, authenticated, service_role;
grant execute on function public.honey_staff_experiments(uuid), public.honey_experiment_metrics(uuid)
to authenticated;
