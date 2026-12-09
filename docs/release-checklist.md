# Release checklist: rate limits and trust measurement

This release adds two migrations, a new Edge Function version and a new website build. Everything in the database is additive, so the order below matters only in one direction: **migrate first, then deploy the Edge Function, then the website.** The previous website keeps working against the new API.

Commands use placeholders in angle brackets. Run them from the repository root. Do not paste secret values into chat, tickets or commits.

## 0. Before you start

- [ ] `main` contains the release (`git log --oneline -5`) and `git status` is clean.
- [ ] You know the hosted project reference and have run `npx supabase login` and `npx supabase link --project-ref <project-ref>`.
- [ ] You have a recent backup or a point-in-time-recovery window on the hosted project.
- [ ] Local checks pass: `npm run api:check`, `npm run api:spec:check`, `npm run test:api:unit`, and in `web/` `npm run check` and `npm run build`.

## 1. Database

Review what will run, then apply it:

```sh
npx supabase db push --dry-run
npx supabase db push
```

It should list exactly these two files, in order:

1. `20261209000100_atomic_rate_limits.sql` replaces `honey_check_api_limits` so that a refused request spends no budget.
2. `20261209000200_trust_responses.sql` adds `honey.trust_responses`, `honey_record_trust` and `honey_trust_metrics`.

Do not run `supabase db reset` against the hosted project, and do not apply the demo seed there.

## 2. Secrets

Generate one new 32-byte value for the proxy. Keep it out of the shell history if the host allows.

```sh
node -p "require('node:crypto').randomBytes(32).toString('hex')"
```

- [ ] Edge Function: `npx supabase secrets set HONEY_PROXY_SECRET=<value>`
- [ ] Website proxy host: set the **same** `HONEY_PROXY_SECRET`.
- [ ] Website proxy host: if a CDN or load balancer is in front, set `HONEY_CLIENT_IP_HEADER` to the header it always overwrites with the real client address (for example `cf-connecting-ip`). Without it the proxy signs the address of the balancer, and every visitor shares one client budget.
- [ ] Confirm `HONEY_WEB_ORIGIN`, `HONEY_STORAGE_ORIGIN` and `HONEY_VISITOR_SECRET` are already set on the Edge Function.

Without `HONEY_PROXY_SECRET` the API still works and logs `proxy_secret_missing` at start-up, but only the global budgets apply.

## 3. Edge Function

```sh
npx supabase functions deploy api
```

- [ ] The start-up log does not show `proxy_secret_missing`.

## 4. Website

```sh
cd web
npm ci
npm run build
```

Publish `web/dist` and run `npm start` (or your host's equivalent) with the variables from `web/.env.example`. The build needs `VITE_SUPABASE_URL`, the **publishable** `VITE_SUPABASE_PUBLISHABLE_KEY` and `VITE_PRODUCER_SLUG`. Never put a secret or service-role key in the website environment.

## 5. Experiment

Trust answers are only accepted while an experiment version is **active** for the producer. Check in the dashboard (staff sign-in) that an active version exists. Landing copy is frozen at activation, so changing a message means a new version, with its own results.

## 6. Verify the release

1. Open the landing page in a private window. The message must stay hidden until you answer the trust question. After the message appears, answer again. The sample form opens only after the second answer.
2. Reload mid-way. The flow must continue from the same step, and an answer recorded earlier must not be overwritten.
3. Sign in to the dashboard. The new section shows your answers and the small-sample warning. Counts increase by one per completed visitor.
4. Send many `POST /api/v1/passports/lookup` requests from one machine and expect HTTP 429 after about 120 in a minute, while a phone on another network is still served.
5. Request the Edge URL directly (not through the website proxy) and confirm it still answers. Those calls share one `direct` budget.
6. Scan a real package QR, confirm the passport page loads, and confirm no console errors.

## 7. Rolling back

- **Website:** redeploy the previous build. It does not use the trust endpoints, so it works with the new API and database.
- **Edge Function:** redeploy the previous commit. The old function works with the new database.
- **Database:** do not drop the new objects while visitors are answering. If you must stop collecting, close or deactivate the experiment version. Remove `honey.trust_responses` only after exporting what you need, because it holds the research answers.

## 8. After release

- [ ] Share the survey link and aim for at least 30 complete answers per message (90 in total) before reading winners. See [reading results](reading-results.md).
- [ ] Sign the producer APK with a private key instead of the Android debug key, and remove the `SYSTEM_ALERT_WINDOW` permission, before giving it to producers.
- [ ] Schedule a purge of expired `honey.api_rate_buckets` rows (see [Edge API](edge-api.md)).
