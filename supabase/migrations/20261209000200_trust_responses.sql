-- Visitors rate how much they trust the honey (1-7) before and after the message they were
-- randomly assigned. The change is the "trust lift" of that message. A row holds no identifier
-- other than the exposure it belongs to, and no free text.
create table honey.trust_responses (
    exposure_id uuid primary key references honey.exposures,
    before_score smallint not null check (before_score between 1 and 7),
    before_at timestamptz not null default clock_timestamp(),
    after_score smallint check (after_score between 1 and 7),
    after_at timestamptz,
    check ((after_score is null) = (after_at is null)),
    check (after_at is null or after_at >= before_at)
);
alter table honey.trust_responses enable row level security;
revoke all on honey.trust_responses from public, anon, authenticated, service_role;

create function public.honey_record_trust(p_exposure_id uuid, p_visitor_id uuid, p_phase text,
    p_score smallint)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
    experiment_status honey.experiment_status;
    existing honey.trust_responses;
begin
    if p_phase is null or p_phase not in ('before', 'after') or p_score is null
        or p_score not between 1 and 7 then
        raise exception using errcode = '22023', message = 'invalid_trust_response';
    end if;
    select e.status into experiment_status from honey.experiments e
    join honey.exposures x on x.experiment_id = e.id
    where x.id = p_exposure_id and x.visitor_id = p_visitor_id for share of e;
    if not found then
        raise exception using errcode = '22023', message = 'exposure_not_found';
    end if;
    -- Serializes the two answers of one visitor, so a retry cannot interleave with the next phase.
    perform 1 from honey.exposures where id = p_exposure_id for update;
    select * into existing from honey.trust_responses where exposure_id = p_exposure_id;

    if p_phase = 'before' then
        if found then
            if existing.before_score = p_score then
                return jsonb_build_object('phase', 'before', 'recorded', true);
            end if;
            raise exception using errcode = '22023', message = 'trust_before_conflict';
        end if;
        if experiment_status <> 'active' then
            raise exception using errcode = '55000', message = 'active_experiment_required';
        end if;
        insert into honey.trust_responses (exposure_id, before_score) values (p_exposure_id, p_score);
    else
        if not found then
            raise exception using errcode = '55000', message = 'trust_before_required';
        end if;
        if existing.after_score is not null then
            if existing.after_score = p_score then
                return jsonb_build_object('phase', 'after', 'recorded', true);
            end if;
            raise exception using errcode = '22023', message = 'trust_after_conflict';
        end if;
        if experiment_status <> 'active' then
            raise exception using errcode = '55000', message = 'active_experiment_required';
        end if;
        update honey.trust_responses set after_score = p_score,
            after_at = greatest(clock_timestamp(), before_at)
        where exposure_id = p_exposure_id;
    end if;
    return jsonb_build_object('phase', p_phase, 'recorded', true);
end;
$$;

-- Only visitors who saw the message are counted. Trust is analysed on complete before/after pairs.
create function public.honey_trust_metrics(p_experiment_id uuid)
returns table (slot text, theme honey.variant_theme, unique_exposed bigint,
    unique_requesting bigint, n_trust bigint, mean_before numeric, mean_after numeric,
    lift_sum bigint, lift_sum_squares bigint)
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
        count(t.exposure_id) filter (where t.after_score is not null),
        avg(t.before_score) filter (where t.after_score is not null),
        avg(t.after_score) filter (where t.after_score is not null),
        coalesce(sum(t.after_score - t.before_score) filter (where t.after_score is not null), 0)::bigint,
        coalesce(sum((t.after_score - t.before_score)::bigint * (t.after_score - t.before_score))
            filter (where t.after_score is not null), 0)::bigint
    from honey.variants v
    left join honey.exposures x on x.experiment_id = v.experiment_id and x.variant_id = v.id
        and x.exposed_at is not null
    left join honey.sample_requests r on r.exposure_id = x.id
    left join honey.trust_responses t on t.exposure_id = x.id
    where v.experiment_id = p_experiment_id group by v.slot, v.theme order by v.slot;
end;
$$;

revoke execute on function
    public.honey_record_trust(uuid, uuid, text, smallint),
    public.honey_trust_metrics(uuid)
from public, anon, authenticated, service_role;
grant execute on function public.honey_record_trust(uuid, uuid, text, smallint) to service_role;
grant execute on function public.honey_trust_metrics(uuid) to authenticated;
