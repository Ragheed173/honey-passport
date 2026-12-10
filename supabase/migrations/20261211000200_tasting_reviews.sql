-- Verified tasting reviews. Only someone who recorded a scan of a real jar can rate it, once per
-- jar and visitor. Ratings are 1-5 stars plus at most three fixed descriptions; there is no free
-- text, so nothing needs moderation and no personal data is stored.
create table honey.tasting_reviews (
    id uuid primary key default gen_random_uuid(),
    package_code_id uuid not null,
    scan_id uuid not null,
    visitor_id uuid not null,
    rating smallint not null check (rating between 1 and 5),
    tags text[] not null default '{}' check (
        cardinality(tags) <= 3
        and tags <@ array['rich_taste', 'thick', 'natural', 'aroma', 'worth_price']::text[]
    ),
    created_at timestamptz not null default clock_timestamp(),
    foreign key (package_code_id, scan_id) references honey.scan_events (package_code_id, scan_id),
    unique (package_code_id, visitor_id),
    unique (package_code_id, scan_id)
);
create index tasting_reviews_by_code on honey.tasting_reviews (package_code_id);
alter table honey.tasting_reviews enable row level security;
revoke all on honey.tasting_reviews from public, anon, authenticated, service_role;

-- What every passport of this producer shows: how many verified buyers rated it, the mean
-- rating and how often each description was chosen. Only published batches count.
create function honey.review_summary(p_producer_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
    with reviews as (
        select r.rating, r.tags from honey.tasting_reviews r
        join honey.package_codes c on c.id = r.package_code_id
        join honey.batches b on b.id = c.batch_id and b.status = 'published'
        where b.producer_id = p_producer_id
    )
    select jsonb_build_object(
        'count', (select count(*) from reviews),
        'average', (select round(avg(rating), 2) from reviews),
        'tags', coalesce((
            select jsonb_agg(jsonb_build_object('tag', tag, 'count', n) order by n desc, tag)
            from (select t.tag, count(*) as n from reviews, unnest(reviews.tags) as t(tag) group by t.tag) counted
        ), '[]'::jsonb)
    );
$$;

create function public.honey_record_review(p_code text, p_scan_id uuid, p_visitor_id uuid,
    p_rating smallint, p_tags text[])
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
    code_id uuid;
    owner_id uuid;
    clean_tags text[] := coalesce((select array_agg(distinct t order by t) from unnest(p_tags) as t), '{}');
    existing honey.tasting_reviews;
begin
    if p_visitor_id is null or p_rating is null or p_rating not between 1 and 5
        or cardinality(clean_tags) <> coalesce(cardinality(p_tags), 0) then
        raise exception using errcode = '22023', message = 'invalid_review';
    end if;
    select c.id, b.producer_id into code_id, owner_id from honey.package_codes c
    join honey.batches b on b.id = c.batch_id and b.status = 'published'
    join honey.scan_events s on s.package_code_id = c.id and s.scan_id = p_scan_id
    where c.code = p_code;
    if not found then
        raise exception using errcode = '22023', message = 'scan_not_found';
    end if;

    insert into honey.tasting_reviews (package_code_id, scan_id, visitor_id, rating, tags)
    values (code_id, p_scan_id, p_visitor_id, p_rating, clean_tags)
    on conflict do nothing;
    if not found then
        select * into existing from honey.tasting_reviews r
        where r.package_code_id = code_id and (r.visitor_id = p_visitor_id or r.scan_id = p_scan_id)
        order by (r.visitor_id = p_visitor_id) desc limit 1;
        if existing.visitor_id is distinct from p_visitor_id or existing.rating <> p_rating
            or existing.tags <> clean_tags then
            raise exception using errcode = '22023', message = 'review_conflict';
        end if;
    end if;
    return honey.review_summary(owner_id);
end;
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
            'reviews', honey.review_summary(p.id),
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

revoke execute on function honey.review_summary(uuid) from public, anon, authenticated, service_role;
revoke execute on function public.honey_record_review(text, uuid, uuid, smallint, text[])
from public, anon, authenticated, service_role;
grant execute on function public.honey_record_review(text, uuid, uuid, smallint, text[]) to service_role;
