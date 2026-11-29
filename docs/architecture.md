# Honey Passport backend architecture

## C4 system context

```mermaid
C4Context
    title Honey Passport system context
    Person(visitor, "Consumer in Qatar", "Scans a package or visits the campaign page")
    Person(producer, "Producer staff", "Publishes batches and issues package codes")
    Person(marketing, "Marketing staff", "Reads experiment and scan aggregates")
    System(honey, "Naba Al-Safa Honey Passport", "Public passport and campaign, private producer and marketing operations")
    Rel(visitor, honey, "Reads passport, records a scan, or requests a sample", "HTTPS")
    Rel(producer, honey, "Manages evidence and print batches", "HTTPS")
    Rel(marketing, honey, "Compares message conversion and scan activity", "HTTPS")
```

## C4 containers

```mermaid
C4Container
    title Honey Passport containers
    Person(consumer, "Consumer", "Public visitor")
    Person(staff, "Staff", "Producer or marketing")
    System_Boundary(honey, "Honey Passport") {
        Container(web, "Website and first-party proxy", "React and HTTPS proxy", "Public and marketing UI, preserves visitor and Auth headers")
        Container(mobile, "Producer app", "React Native, planned", "Batch, evidence and QR label workflows")
        Container(edge, "Versioned API", "TypeScript Supabase Edge Function", "Validates HTTP input, verifies sessions, applies quotas and calls RPCs")
        Container(auth, "Auth", "Supabase Auth", "Issues and verifies user sessions")
        ContainerDb(database, "Database", "PostgreSQL and PostgREST", "RLS, atomic workflow RPCs, aggregate metrics and quotas")
        ContainerDb(storage, "Evidence", "Supabase Storage", "Private photo and PDF bucket")
    }
    Rel(consumer, web, "Uses passport and campaign", "HTTPS")
    Rel(staff, web, "Uses dashboard", "HTTPS")
    Rel(staff, mobile, "Uses producer tools")
    Rel(web, auth, "Signs staff in", "HTTPS")
    Rel(mobile, auth, "Signs producer in", "HTTPS")
    Rel(web, edge, "Sends same-origin browser requests through the proxy", "JSON over HTTPS")
    Rel(mobile, edge, "Calls staff API with user access token", "JSON or binary over HTTPS")
    Rel(edge, auth, "Verifies bearer session", "HTTPS")
    Rel(edge, database, "Runs narrow service RPCs and per-user staff RPCs", "PostgREST")
    Rel(edge, storage, "Uploads as caller and signs published evidence", "Storage API")
    Rel(web, storage, "Reads short-lived signed evidence", "HTTPS")
```

The website design is an interactive prototype. The React website, its first-party proxy and the planned mobile app consume this backend through the [HTTP contract](openapi.json).

## Code structure

| Layer | Responsibility |
| --- | --- |
| `supabase/functions/_shared` | Zod payload and response schemas, route metadata, and synthetic contract examples |
| `api/http.ts` and `api/app.ts` | Routing, origin and auth gates, JSON or binary validation, response projection and error envelopes |
| `api/public-use-cases.ts` and `api/staff-use-cases.ts` | Workflow orchestration, rate budgets, cookie use, publication and QR export shaping |
| `api/supabase.ts` | Scoped Auth, PostgREST and Storage calls with timeouts and sanitized errors |
| `supabase/migrations` | Authorization, private tables, immutable experiment versions, fixed-window counters and atomic changes |

## Passport scan sequence

```mermaid
sequenceDiagram
    actor Visitor
    participant Web as Website and proxy
    participant API as Edge API
    participant DB as PostgreSQL
    participant Storage as Private Storage
    Visitor->>Web: Open printed package URL
    Web->>API: POST /passports/lookup with code in body
    API->>DB: Check quotas and read public projection
    opt Published attachments exist
        API->>Storage: Sign selected paths for five minutes
    end
    API-->>Web: Current status and applicable metadata
    Web-->>Visitor: Show status and batch information
    Visitor->>Web: Intentionally register scan
    Web->>API: POST /passports/scans with code and stable scan ID
    API->>DB: Check quotas and call honey_record_scan
    alt Known public code
        DB->>DB: Lock code row, replay existing scan or insert one event
        DB-->>API: Classification for this scan
    else Unknown or withdrawn
        DB-->>API: Unknown
    end
    API-->>Web: Status without internal identifiers
```

## Landing sample sequence

```mermaid
sequenceDiagram
    actor Visitor
    participant Web as Website and proxy
    participant API as Edge API
    participant DB as PostgreSQL
    Visitor->>Web: Open campaign page
    Web->>API: POST /landing/assignment with producer slug
    API->>API: Verify or issue signed visitor cookie
    API->>DB: Assign or reuse variant for active version
    API-->>Web: Variant and exposure ID, plus cookie if new
    Web-->>Visitor: Render message
    Web->>API: POST /landing/exposures with exposure and cookie
    API->>DB: Record exposure for matching visitor
    Visitor->>Web: Submit a contact channel
    Web->>API: POST /landing/samples with exposure, cookie and request ID
    API->>DB: Validate owner and exposure, apply idempotency
    DB->>DB: Store request and private contact atomically
    API-->>Web: Opaque sample ID
```

## Architecture decision records

- [ADR 001 | Passive lookup and explicit scan registration](adr/001-scan-semantics.md)
- [ADR 002 | Tenant authorization with the original staff token](adr/002-tenant-authorization.md)
- [ADR 003 | Sticky assignment per experiment version](adr/003-experiment-assignment.md)
