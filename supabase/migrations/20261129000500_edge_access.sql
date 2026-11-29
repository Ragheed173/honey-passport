create table honey.api_rate_buckets (
    scope text not null,
    key_hash text not null,
    window_end bigint not null,
    hits integer not null check (hits > 0),
    primary key (scope, key_hash, window_end)
);
create index api_rate_buckets_expiry on honey.api_rate_buckets (window_end);
alter table honey.api_rate_buckets enable row level security;
revoke all on honey.api_rate_buckets from public, anon, authenticated, service_role;

create function public.honey_check_api_limits(p_checks jsonb)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
    counter record;
    now_epoch bigint := floor(extract(epoch from clock_timestamp()));
    expiry bigint;
begin
    if jsonb_typeof(p_checks) is distinct from 'array' or jsonb_array_length(p_checks) not between 1 and 4 then
        raise exception using errcode = '22023', message = 'invalid_throttle_config';
    end if;
    for counter in
        select * from jsonb_to_recordset(p_checks)
            as limits(scope text, key_hash text, max_hits integer, seconds integer)
    loop
        if counter.scope is null or counter.scope !~ '^[a-z_]{1,48}$'
            or counter.key_hash is null or counter.key_hash !~ '^[0-9a-f]{64}$'
            or counter.max_hits is null or counter.max_hits not between 1 and 20000
            or counter.seconds is null or counter.seconds not between 5 and 86400 then
            raise exception using errcode = '22023', message = 'invalid_throttle_config';
        end if;
        expiry := (now_epoch / counter.seconds + 1) * counter.seconds;
        insert into honey.api_rate_buckets as bucket (scope, key_hash, window_end, hits)
        values (counter.scope, counter.key_hash, expiry, 1)
        on conflict (scope, key_hash, window_end) do update set hits = bucket.hits + 1
        where bucket.hits < counter.max_hits;
        if not found then
            return (expiry - now_epoch)::integer;
        end if;
    end loop;
    return 0;
end;
$$;

revoke execute on function public.honey_check_api_limits(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.honey_check_api_limits(jsonb) to service_role;

-- Give the mobile attachment list an explicit authorization failure for inaccessible batches.
create or replace function public.honey_staff_attachments(p_batch_id uuid)
returns setof honey.batch_attachments
language plpgsql stable security definer set search_path = ''
as $$
declare
    owner_id uuid;
begin
    select b.producer_id into owner_id from honey.batches b where b.id = p_batch_id;
    perform honey.require_producer(owner_id);
    return query select * from honey.batch_attachments where batch_id = p_batch_id order by created_at, id;
end;
$$;
