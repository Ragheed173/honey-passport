# Naba Al-Safa Honey Passport

Supabase database and TypeScript Edge API for the Arabic-first honey passport and three-message landing experiment. The website and the later producer app share the versioned HTTP interface. The local seed uses synthetic batch and campaign data.

The React website lives in [web/](web/README.md), with its own install, development, and production commands.

## Run locally

Requires Node.js 22 or later and a running Docker-compatible runtime. Run these commands from this directory.

```sh
npm ci
npm run db:start
```

The Supabase CLI applies the migrations and demo seed on a fresh start. To rebuild the **local** database from scratch, run `npm run db:reset`. This removes data in this project's local database. The seed provides the producer slug `naba-al-safa-demo`, published batch `DEMO-001`, one draft batch, and three labeled Arabic variants. The known demo QR token is `dededededededededededededededededededededededede` (the pair `de` repeated 24 times). Demo evidence files and staff accounts are intentionally absent.

## Run the Edge API

Copy [supabase/functions/.env.example](supabase/functions/.env.example) to `supabase/functions/.env`. Set `HONEY_VISITOR_SECRET` to a fresh 32-byte random value encoded as 64 hex characters. Use a private local shell to generate it with `node -p "require('node:crypto').randomBytes(32).toString('hex')"`. Optionally set `HONEY_PROXY_SECRET` to a second 64-hex value and use the same value in `web/.env.local`, so the website proxy can vouch for each client's address and the API can throttle clients individually. Leave the Supabase URL and keys to the Edge runtime. Set the website origin to the origin that will proxy the API and the Storage origin to the browser-reachable Supabase gateway.

For API development from a stopped stack, start the backing services and let `api:serve` own the Edge runtime. Leave the second command running while you use the API.

```sh
npx supabase start -x edge-runtime
npm run api:serve
```

The direct local gateway path is `http://127.0.0.1:54321/functions/v1/api/v1`. Website requests should use the configured first-party origin and `/api/v1`; the website proxy maps it to the gateway path and preserves `Origin`, `Cookie`, and `Set-Cookie`. Native clients use the gateway path with the user's Supabase Auth access token. See [API setup and usage](docs/edge-api.md) for details, including the hosted deployment order.

In the local-test shell below, run `npm run test:api` with the four gateway variables set and the Edge Function running. Set `HONEY_TEST_WEB_ORIGIN` if you configured an origin other than the loopback example. Run `npm run test:api:unit` to test the HTTP handler and cookie independently. The `api:check` and `api:spec:check` scripts verify TypeScript and contract generation.

Run the database suite against the seeded local database. In PowerShell:

```powershell
$env:HONEY_TEST_DATABASE_URL = (npx supabase status -o json | ConvertFrom-Json).DB_URL
npm run test:db
Remove-Item Env:HONEY_TEST_DATABASE_URL
```

In Bash with `jq`:

```sh
HONEY_TEST_DATABASE_URL="$(npx supabase status -o json | jq -r .DB_URL)" npm run test:db
```

The test connection represents the database owner so it can create synthetic staff and impersonate Supabase roles. The policy test rolls back its fixtures. The concurrency test uses independently committed connections, verifies actual PostgreSQL lock contention, and cleans up its own records.

The gateway smoke test checks local Auth, PostgREST grants, QR export, a real private upload and signed download, and the sample request RPC. Run it against the same local stack. In PowerShell:

```powershell
$local = npx supabase status -o json | ConvertFrom-Json
$env:HONEY_TEST_DATABASE_URL = $local.DB_URL
$env:HONEY_TEST_API = $local.API_URL
$env:HONEY_TEST_ANON = $local.ANON_KEY
$env:HONEY_TEST_SERVICE = $local.SERVICE_ROLE_KEY
npm run test:gateway
Remove-Item Env:HONEY_TEST_DATABASE_URL, Env:HONEY_TEST_API, Env:HONEY_TEST_ANON, Env:HONEY_TEST_SERVICE
```

## Project layout

| Path | Contents |
| --- | --- |
| [supabase/migrations](supabase/migrations) | Domain model, authorization and Storage, QR operations, experiment operations |
| [supabase/seed.sql](supabase/seed.sql) | Local demonstration data |
| [tests/database.test.cjs](tests/database.test.cjs) | Role, isolation, state, idempotency, and concurrency tests |
| [tests/gateway-smoke.cjs](tests/gateway-smoke.cjs) | Auth, Data API, and Storage smoke test |
| [tests/api.test.cjs](tests/api.test.cjs) | HTTP integration against local Edge, Auth, PostgreSQL, and Storage |
| [docs/data-model.md](docs/data-model.md) | Mermaid ERD, data dictionary, and architecture decisions |
| [docs/openapi.json](docs/openapi.json) | OpenAPI 3.1 schema and request and response examples |
| [docs/edge-api.md](docs/edge-api.md) | Integration, operational controls, and endpoint examples |
| [docs/architecture.md](docs/architecture.md) | C4 and sequence diagrams, with architectural decision records |
| [docs/release-checklist.md](docs/release-checklist.md) | Ordered steps to deploy and verify this release |
| [docs/reading-results.md](docs/reading-results.md) | How to read the trust and conversion results, in Arabic |
| [docs/demo-script.md](docs/demo-script.md) | 30-minute discussion script: 15 minutes of talk split across seven people, 15 of questions |
| [docs/demo-technical.md](docs/demo-technical.md) | Technical appendix for the judging demo: hosting, demo data, cards, limits |
| [docs/backend-interface.md](docs/backend-interface.md) | RPC signatures, privileges, responses, and integration flows |

## Add a local staff user

Create a user through Supabase Auth. As a database operator, assign the user's Auth UUID to a producer using a parameterized query. Use role `producer` for batch operations and `marketing` for dashboard access.

```sql
insert into honey.staff_memberships (producer_id, user_id, role)
select id, $1::uuid, $2::honey.staff_role
from honey.producers
where slug = 'naba-al-safa-demo';
```

For a hosted deployment, review and apply the migrations to the intended Supabase project with the [Supabase migration workflow](https://supabase.com/docs/guides/local-development/database-migrations). Provision actual producers and staff in that environment and omit the demonstration seed. Deploy the Edge Function and connect the website proxy before printing passport URLs.
