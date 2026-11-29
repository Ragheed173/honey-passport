create schema honey;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create type honey.staff_role as enum ('producer', 'marketing');
create type honey.batch_status as enum ('draft', 'published', 'archived');
create type honey.attachment_kind as enum ('photo', 'lab_report');
create type honey.experiment_status as enum ('draft', 'active', 'closed');
create type honey.variant_theme as enum ('origin', 'lab_report', 'tasting');
create type honey.contact_channel as enum ('email', 'phone');

create table honey.producers (
    id uuid primary key default gen_random_uuid(),
    slug text not null unique check (slug ~ '^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$'),
    name_ar text not null check (char_length(btrim(name_ar)) between 1 and 120),
    name_en text not null check (char_length(btrim(name_en)) between 1 and 120),
    created_at timestamptz not null default now()
);

create table honey.staff_memberships (
    producer_id uuid not null references honey.producers,
    user_id uuid not null references auth.users on delete cascade,
    role honey.staff_role not null,
    created_at timestamptz not null default now(),
    primary key (producer_id, user_id)
);
create index staff_memberships_by_user on honey.staff_memberships (user_id, producer_id);

create table honey.batches (
    id uuid primary key default gen_random_uuid(),
    producer_id uuid not null references honey.producers,
    batch_number text not null check (char_length(batch_number) between 1 and 64 and batch_number = btrim(batch_number)),
    product_name_ar text not null check (char_length(btrim(product_name_ar)) between 1 and 120),
    origin_ar text not null check (char_length(btrim(origin_ar)) between 1 and 200),
    harvested_on date,
    packed_on date,
    public_notes_ar text check (char_length(public_notes_ar) <= 1000),
    status honey.batch_status not null default 'draft',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    published_at timestamptz,
    archived_at timestamptz,
    unique (producer_id, id),
    unique (producer_id, batch_number),
    check (packed_on is null or harvested_on is null or packed_on >= harvested_on),
    check (
        (status = 'draft' and published_at is null and archived_at is null)
        or (status = 'published' and published_at is not null and archived_at is null)
        or (status = 'archived' and published_at is not null and archived_at >= published_at
            and archived_at is not null)
    )
);
create index batches_by_producer_updated on honey.batches (producer_id, updated_at desc, id desc);

create table honey.batch_attachments (
    id uuid primary key,
    producer_id uuid not null,
    batch_id uuid not null,
    kind honey.attachment_kind not null,
    content_type text not null,
    object_path text generated always as (
        producer_id::text || '/' || batch_id::text || '/' || id::text ||
        case content_type
            when 'image/jpeg' then '.jpg'
            when 'image/png' then '.png'
            when 'image/webp' then '.webp'
            when 'application/pdf' then '.pdf'
        end
    ) stored not null unique,
    created_at timestamptz not null default now(),
    published_at timestamptz,
    foreign key (producer_id, batch_id) references honey.batches (producer_id, id),
    check (
        (kind = 'photo' and content_type in ('image/jpeg', 'image/png', 'image/webp'))
        or (kind = 'lab_report' and content_type = 'application/pdf')
    )
);
create index batch_attachments_by_batch on honey.batch_attachments (batch_id, id);
create unique index one_published_report_per_batch on honey.batch_attachments (batch_id)
    where kind = 'lab_report' and published_at is not null;

create table honey.code_issuances (
    id uuid primary key default gen_random_uuid(),
    producer_id uuid not null,
    batch_id uuid not null,
    request_id uuid not null,
    requested_by uuid references auth.users on delete set null,
    quantity integer not null check (quantity between 1 and 500),
    created_at timestamptz not null default now(),
    foreign key (producer_id, batch_id) references honey.batches (producer_id, id),
    unique (producer_id, request_id),
    unique (id, batch_id)
);
create index code_issuances_by_batch on honey.code_issuances (batch_id);

create table honey.package_codes (
    id uuid primary key default gen_random_uuid(),
    issuance_id uuid not null,
    batch_id uuid not null,
    package_number integer not null check (package_number between 1 and 500),
    code text not null default encode(extensions.gen_random_bytes(24), 'hex')
        unique check (code ~ '^[0-9a-f]{48}$'),
    created_at timestamptz not null default now(),
    foreign key (issuance_id, batch_id) references honey.code_issuances (id, batch_id),
    unique (issuance_id, package_number)
);
create index package_codes_by_batch on honey.package_codes (batch_id);

create table honey.scan_events (
    package_code_id uuid not null references honey.package_codes,
    scan_id uuid not null,
    is_first boolean not null,
    scanned_at timestamptz not null default clock_timestamp(),
    primary key (package_code_id, scan_id)
);
create unique index one_first_scan_per_code on honey.scan_events (package_code_id) where is_first;
create index scan_events_by_code_and_time on honey.scan_events (package_code_id, scanned_at);

create table honey.experiments (
    id uuid primary key default gen_random_uuid(),
    producer_id uuid not null references honey.producers,
    version integer not null check (version > 0),
    status honey.experiment_status not null default 'draft',
    created_at timestamptz not null default now(),
    started_at timestamptz,
    closed_at timestamptz,
    unique (producer_id, version),
    check (
        (status = 'draft' and started_at is null and closed_at is null)
        or (status = 'active' and started_at is not null and closed_at is null)
        or (status = 'closed' and started_at is not null and closed_at >= started_at
            and closed_at is not null)
    )
);
create unique index one_active_experiment_per_producer on honey.experiments (producer_id)
    where status = 'active';

create table honey.variants (
    id uuid primary key default gen_random_uuid(),
    experiment_id uuid not null references honey.experiments,
    slot text not null check (slot in ('A', 'B', 'C')),
    theme honey.variant_theme not null,
    headline_ar text not null check (char_length(btrim(headline_ar)) between 1 and 160),
    body_ar text not null check (char_length(btrim(body_ar)) between 1 and 500),
    unique (experiment_id, slot),
    unique (experiment_id, theme),
    unique (experiment_id, id)
);

create table honey.exposures (
    id uuid primary key default gen_random_uuid(),
    experiment_id uuid not null,
    variant_id uuid not null,
    visitor_id uuid not null,
    assigned_at timestamptz not null default clock_timestamp(),
    exposed_at timestamptz,
    foreign key (experiment_id, variant_id) references honey.variants (experiment_id, id),
    constraint exposures_one_assignment_per_visitor unique (experiment_id, visitor_id),
    check (exposed_at is null or exposed_at >= assigned_at)
);
create index exposures_by_variant on honey.exposures (experiment_id, variant_id);

create table honey.sample_requests (
    id uuid primary key default gen_random_uuid(),
    exposure_id uuid not null unique references honey.exposures,
    request_id uuid not null,
    requested_at timestamptz not null default clock_timestamp()
);

create table honey.sample_contacts (
    request_id uuid primary key references honey.sample_requests on delete cascade,
    full_name text not null check (char_length(btrim(full_name)) between 1 and 120),
    contact_channel honey.contact_channel not null,
    contact_value text not null,
    check (case contact_channel
        when 'email' then char_length(contact_value) <= 254
            and contact_value ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
        when 'phone' then contact_value ~ '^[+][1-9][0-9]{7,14}$'
    end)
);

revoke all on schema honey from public, anon, authenticated, service_role;
revoke all on all tables in schema honey from public, anon, authenticated, service_role;
-- PostgREST uses schema-qualified enum types while calling these RPCs.
grant usage on schema honey to service_role;

alter table honey.producers enable row level security;
alter table honey.staff_memberships enable row level security;
alter table honey.batches enable row level security;
alter table honey.batch_attachments enable row level security;
alter table honey.code_issuances enable row level security;
alter table honey.package_codes enable row level security;
alter table honey.scan_events enable row level security;
alter table honey.experiments enable row level security;
alter table honey.variants enable row level security;
alter table honey.exposures enable row level security;
alter table honey.sample_requests enable row level security;
alter table honey.sample_contacts enable row level security;
