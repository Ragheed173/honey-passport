# Meet the Beekeeper verification

Date: 2026-12-04. This change adds the optional beekeeper story only.

## Automated checks

| Check | Result |
| --- | --- |
| React/TypeScript production build | Passed |
| Edge TypeScript check and OpenAPI generation/drift check | Passed |
| Existing Edge unit tests | 3 passed |
| Existing database/policy/concurrency tests | 6 passed |
| Existing API integration flows | 4 passed: batch/evidence/QR, Auth boundaries, landing experiment/sample retries, quotas |
| New database/API integration | 2 scenario tests passed with synthetic producer, second producer and marketing accounts |
| Real signed-URL expiry | Passed; fetched the original Storage URL after its actual 120-second token expiry, confirmed rejection |

The beekeeper tests exercise private drafts and portraits; anonymous and marketing restrictions; cross-tenant reads, edits, association and withdrawal; direct SQL RLS and composite-FK rejection; unsupported/oversized uploads; immutable-file retry/conflicting bytes; private account/timestamp consent; reviewed-publication conflicts; atomic publication; frozen stories/images after reusable-profile edits; text-only/no-card variants; withdrawal with a working passport; unchanged explicit scan/retry semantics; and concurrent selection/publication.

## Browser verification

WebKit with iPhone 13 settings (390 × 844 CSS pixels, Arabic locale, reduced motion), using the real local React app, Edge handler, PostgreSQL, Auth and Storage:

- Sign in, create a draft, create a fictional beekeeper, reject HEIC with instructions, upload a portrait.
- Simulate losing a successfully committed upload response through a raw-byte test proxy; retry uses the same ID and bytes and completes.
- Preview, confirm consent, approve the card, check that the draft QR remains unknown, review the explicit public disclosure, publish.
- Open the batch QR, read the correct story, load its private signed image, verify no horizontal overflow or page errors.
- Simulate the browser timer reaching URL expiry, display the text-preserving fallback, renew through passive lookup. Real server-side expiry was tested separately above.
- Edit the reusable profile and confirm the published story stays fixed; confirm lookup and image renewal have recorded zero scans.
- Explicitly record a scan, withdraw the card, reload the same QR and confirm the passport still renders without the beekeeper section.
- Verify a text-only card with no locality, a desktop viewport (1440 × 1000), an invalid code, and sign-out.

An initial retry test exposed WebKit interception changing binary request payloads. The final test uses a raw HTTP proxy for deliberate response loss; it leaves the browser's bytes untouched. The final complete browser run passed.

**Physical iPhone:** not tested. WebKit emulation does not establish physical Safari photo-library, share-sheet or hardware behavior. **Printed-label/second-phone scan:** not performed in this change; QR URLs and explicit scan flows were checked programmatically and in the browser.

All temporary local fixtures were removed, including those left by the first interrupted browser test. The optional seed contains clearly labeled fictional text profiles and no real portrait or consent claim.

## Hosted deployment verification

- Applied migration `20261204000100_beekeepers.sql` to the existing Supabase demo project and deployed its `api` Edge function.
- Render deploy `dep-dc9ihtsipgvc738pmf8g` reached **live** with implementation commit `00020ccdfa1598eb211f3a4ef11a00c9da94cd76`.
- Repeated the full producer flow in WebKit with iPhone 13 settings against the actual Render origin and hosted Supabase Auth/database/Storage: sign-in, new draft/profile, real private PNG upload, fictional-demo declaration, preview, draft QR hidden, reviewed publication, exact QR passport, image display, frozen story after profile edit, withdrawal without hiding the passport, and logout. Both phone and desktop layouts were inspected; no page errors or horizontal overflow were observed.
- No explicit scan was requested during this hosted beekeeper test. The passport stayed `registered` through page loads, image loads, profile edit and withdrawal, confirming passive access did not record a scan.
- Ran the existing producer browser regression on the published site: create/edit a draft with **no beekeeper**, upload photo/PDF evidence, publish, issue QR labels, decode the QR to its exact backend URL, open the public passport, download/parse the printable PDF, re-export and sign out. Passed. Lost-response retries were exercised locally, not injected into this hosted regression.
- Removed the exact temporary hosted test batches, profiles, portraits and related rows. Installed the two fictional seed profiles for reuse; a separately labeled `BEEKEEPER-DEMO-001` public text-card example is retained for demonstration. It is explicitly fictional, not a real beekeeper or authenticity claim.

The physical-device limitations above still apply to the hosted verification.
