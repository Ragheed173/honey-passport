# Naba Al-Safa Honey Passport web

Arabic RTL React and TypeScript MVP. The app uses the [website design handoff](../design/HANDOFF.md), the supplied Naba Al-Safa logo, and the versioned [Edge API contract](../docs/openapi.json).

## Run locally

Open the app at `http://127.0.0.1:4173` after starting the local server. Opening `web/index.html` directly from the file explorer uses `file://`, so it displays a link to the running app.

1. Start and seed the local Supabase stack and serve the Edge function using the [project setup](../README.md#run-the-edge-api). Use `HONEY_WEB_ORIGIN=http://127.0.0.1:4173` and a browser-reachable `HONEY_STORAGE_ORIGIN` in the Edge environment.
2. Keep `web/` and `supabase/` in the same checkout for the shared schemas. In `web/`, copy [.env.example](.env.example) to `.env.local`. Fill in the Supabase publishable key or the local anon key printed by the Supabase CLI. Set the campaign slug to the producer in your database. The default example slug targets the local seed campaign.
3. Run the app and open `http://127.0.0.1:4173`.

```sh
npm ci
npm run dev
```

Create a real Auth test account and assign it a producer or marketing membership using the [staff setup](../README.md#add-a-local-staff-user). Anonymous visitors can open a seeded passport at `/p/dedededededededededededededededededededededededede`. This seed batch illustrates an absent report and photos. Production campaigns use their configured producer slug and package URLs.

## Production build

```sh
npm run build
npm start
```

`npm start` serves the compiled app and proxies `/api/v1/*` to `HONEY_EDGE_BASE_URL` on the same origin. Set the browser-side Supabase settings at build time and supply the same Supabase URL to the production server's connection policy. Set the Edge function's `HONEY_WEB_ORIGIN` to the website's exact HTTPS origin and use a TLS terminator or HTTPS hosting proxy. If serving `dist/` on a different host, configure a first-party API proxy with the same cookie and origin forwarding, SPA fallback for all four routes, and a no-referrer policy so package paths stay out of external referrers. Use the [Edge configuration](../docs/edge-api.md#website-and-staff-access) for gateway details.

Only the publishable key is a browser setting. The build rejects secret-key formats and legacy JWTs whose role is other than anon. Tenant authorization stays in the Edge function and PostgreSQL. Sample contact fields remain in component memory and are cleared on success. Supabase Auth owns the staff session. The QR retry cache stores a pending request UUID keyed by a digest of the code for the current browser tab.

## Routes and behavior

| Route | Behavior |
| --- | --- |
| `/` | Fetches the server-assigned headline and body. Records one exposure when the assigned heading enters the visible viewport while the tab is visible. All variants share the same CTA and form. An unchanged retry reuses the sample request ID. |
| `/p/:code` | Reads the published passport on load. Only **سجّل مسح العبوة** records an event. Failed or interrupted registration reuses the pending scan ID. Displays registered, repeat and unknown states, plus signed and missing evidence. |
| `/dashboard` | Protected by the staff session, with producer memberships and aggregate data checked by the API. Conversion applies to a selected experiment version. The period control applies to scan counts. A null conversion displays an em dash, and fewer than 30 unique visitors in any populated comparison triggers a descriptive low-volume notice. |
| `/login` | Email and password sign-in through Supabase Auth, with localized validation and error recovery. |
| `/producer` | Producer portal for Safari and other mobile browsers. Reuses the staff session and the Android app's batch, attachment and issuance API. |

## Producer portal

The optional **مربّي الدفعة** section supports reusable beekeeper profiles, phone photo upload, a consented public preview, and separate per-batch withdrawal. An approved snapshot stays fixed when the reusable profile changes. Portraits are private and public links expire after two minutes. See [implementation and test setup](../docs/beekeepers.md).

Open `/producer` on the phone and sign in with a user who has a `producer` membership. Create or edit a draft, upload photos and a PDF report, select the attachments, and confirm publication. A published batch can issue 1–500 labels. Prepare the A4 PDF and then download it or open it in Safari. To print or save on iPhone, use the share menu in the PDF viewer. Each label encodes the exact public passport URL returned by the server.

Draft edits, upload fingerprints and issuance retry IDs are stored in the browser for the signed-in account. The list of re-exportable groups is kept in the issuing browser. Published batches and files are shared with the Android app through the API. Drafts and unselected attachments stay private on the server.

Feature code lives in `src/features/`; API/runtime schemas and formatting are centralized in `src/lib/`, and shared visuals are in `src/components/`. The staff bundle loads only on staff routes. The two approved photo sizes are served with responsive sources, and the exact source logo and local font assets are bundled in `public/brand/`.

## Data and verification

The app always calls live APIs. The separate [HTML design prototype](../design/index.html) contains the simulated flows. With the local seed configuration, sample requests create real records in the local database using synthetic campaign and contact data, and the website identifies the seeded campaign as a demonstration. The backend's QR status and signed evidence sources are preserved.

The TypeScript production build passed. The production server and same-origin proxy were exercised in Chromium at 1440 × 1000 and 390 × 844 against the local Supabase Edge Function, Auth, PostgreSQL, and Storage.

- All three server-assigned messages rendered. A message that loaded below the viewport produced no exposure until it was shown.
- Form validation, email and phone inputs, and replay of a committed sample request after a dropped response passed. The database held one sample per exposure.
- Direct and reloaded QR links read the passport without creating scan events. Explicit registration, replay after a dropped response, repeat and invalid codes, and signed and missing evidence passed.
- Staff sign-in, invalid credentials, sign-out, session restoration, and an authenticated account without a staff membership were exercised. Dashboard version selection, empty and low-volume analytics, and scan-period filtering used the real aggregate endpoints.
- Reduced motion removed the droplet animation on the phone viewport. Both viewport widths passed the page overflow check.

These checks used the local seed campaign, temporary Auth accounts, synthetic contacts and test batch data, and temporary Storage uploads. The tests removed their fixtures after the run.
