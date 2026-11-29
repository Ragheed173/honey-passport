# ADR 001 Passive lookup and explicit scan registration

**Accepted.** The QR destination may be opened by a phone camera, a browser prefetcher or a preview service. These requests should show the current public passport without creating scan events.

Use separate POST operations for the lookup and registration. The lookup sends the package code in its JSON body so function access logs can use a stable route. The registration uses a client-generated UUID that survives network retries. PostgreSQL locks the package row and applies the unique first-scan constraint in the same transaction as event recording.

The result of a replay is the classification of the original event while the package remains publicly resolvable. A lookup always shows the currently committed classification. Unknown, draft and archived packages share the same public status. UI copy should describe the matching record and treat repeat activity as a caution. Browser route logging must redact the code on the QR destination.
