# ADR 003 Sticky assignment per experiment version

**Accepted.** The same browser should keep receiving its assigned message in a given experiment version. Record exposure when the message actually renders so a requested assignment alone does not affect the conversion denominator.

The web proxy keeps the API first-party. The server issues an opaque random visitor ID with a signed, expiring, HttpOnly cookie. PostgreSQL assigns at most one variant to that visitor per version. An exposure and sample request must match that visitor. Conversion is the number of unique requesting visitors divided by the number of unique exposed visitors for that variant. Contact information stays separate from the analytics response.

The cookie is stable for 30 days on that browser. Clearing it, switching browsers or rotating the signing secret can create a new visitor. Activating a new version freezes the prior copy and starts a separate measurement period. Per-visitor, per-contact and global budgets protect the MVP writes. They use scoped HMAC digests and cannot identify distinct humans across devices.
