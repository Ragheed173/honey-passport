# ADR 002 Tenant authorization with the original staff token

**Accepted.** The shared Edge Function serves the public website and staff operations from the same versioned router. Each staff handler first verifies the bearer token through Supabase Auth, then passes the user's token to PostgREST and Storage. Producer-scoped RPCs and RLS determine the user's allowed rows and actions. Both staff roles can see aggregate metrics. Producer mutation and QR export require the producer role on the matching tenant.

Use a separate server-only client for public passport and campaign RPCs, throttle checks, and the signing of paths selected from published evidence. Public responses are projected through response schemas. The upload runs with the author's token in the private bucket. Its immutable key and existing-byte comparison distinguish a retry from an attempt to replace evidence under the same attachment ID.

The Edge gateway accepts public requests so the function can route them. A staff handler never elevates its request to service role. Deployment separates public credentials, service credentials and the cookie secret. Signed evidence links can outlive an archive operation for the remainder of their five-minute validity.
