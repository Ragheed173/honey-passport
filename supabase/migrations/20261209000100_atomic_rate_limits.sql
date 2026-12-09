-- A rejected request must not consume any budget. The previous function committed the counters it had
-- already incremented before it reached an exhausted one, so requests refused by a narrow budget
-- (one visitor, one code) still drained the shared global budget. Every counter now moves inside one
-- sub-transaction that is rolled back as a whole when any budget is exhausted.
create or replace function public.honey_check_api_limits(p_checks jsonb)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
    counter record;
    now_epoch bigint := floor(extract(epoch from clock_timestamp()));
    expiry bigint;
    retry_after integer := 0;
begin
    if jsonb_typeof(p_checks) is distinct from 'array' or jsonb_array_length(p_checks) not between 1 and 4 then
        raise exception using errcode = '22023', message = 'invalid_throttle_config';
    end if;
    begin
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
                retry_after := (expiry - now_epoch)::integer;
                raise exception using errcode = 'HY429', message = 'rate_limited';
            end if;
        end loop;
    exception when sqlstate 'HY429' then
        -- Local variables survive the rollback, which discards every increment made above.
        return retry_after;
    end;
    return 0;
end;
$$;
