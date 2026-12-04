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

All temporary local fixtures from completed test runs were removed. The optional seed contains clearly labeled fictional text profiles and no real portrait or consent claim. Cloud deployment verification is recorded after rollout below.
