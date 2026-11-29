import assert from "node:assert/strict";
import { createApp } from "../supabase/functions/api/app.ts";
import { readBytes } from "../supabase/functions/api/bytes.ts";
import type { Config } from "../supabase/functions/api/config.ts";
import { ApiError } from "../supabase/functions/api/errors.ts";
import { createVisitors } from "../supabase/functions/api/visitors.ts";

const config: Config = {
  supabaseUrl: "https://project.example",
  publishableKey: "unused-publishable",
  serviceKey: "unused-service",
  publicWebOrigin: "https://honey.example",
  publicStorageOrigin: "https://project.example",
  visitorSecret: new Uint8Array(32).fill(7),
};

Deno.test("canonical routing, credentialed preflight and forbidden origins", async () => {
  let upstreamCalls = 0;
  const app = createApp(config, async () => {
    upstreamCalls += 1;
    return Response.json(0);
  });
  const target = config.publicWebOrigin + "/api/v1/landing/assignment";
  const trusted = await app(
    new Request(target, {
      method: "OPTIONS",
      headers: { Origin: config.publicWebOrigin, "Access-Control-Request-Method": "POST" },
    }),
  );
  assert.equal(trusted.status, 204);
  assert.equal(trusted.headers.get("access-control-allow-origin"), config.publicWebOrigin);
  assert.equal(trusted.headers.get("access-control-allow-credentials"), "true");
  const untrusted = await app(
    new Request(target, {
      method: "OPTIONS",
      headers: { Origin: "https://untrusted.example", "Access-Control-Request-Method": "POST" },
    }),
  );
  assert.equal(untrusted.status, 403);
  assert.equal(untrusted.headers.get("access-control-allow-origin"), null);

  const lookup = await app(
    new Request(config.publicWebOrigin + "/api/v1/passports/lookup", {
      method: "POST",
      body: JSON.stringify({ code: "invalid" }),
      headers: { "Content-Type": "application/json" },
    }),
  );
  assert.equal(lookup.status, 200);
  assert.deepEqual(await lookup.json(), { status: "unknown" });
  assert.equal(lookup.headers.get("set-cookie"), null);
  assert.equal(upstreamCalls, 1); // Throttle only. No database passport or scan call.
});

Deno.test("production visitor cookie is signed, secure, scoped and expires", async () => {
  let clock = 0;
  const visitors = createVisitors(config, () => clock);
  const original = await visitors.getOrCreate(new Request(config.publicWebOrigin));
  assert.match(original.cookie ?? "", /^__Host-honey_visitor=/);
  assert.match(
    original.cookie ?? "",
    /; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/,
  );
  const pair = original.cookie!.split(";", 1)[0];
  const request = new Request(config.publicWebOrigin, { headers: { Cookie: pair } });
  assert.equal(await visitors.require(request), original.id);
  assert.equal((await visitors.getOrCreate(request)).cookie, undefined);
  const tampered = pair.slice(0, -1) + (pair.at(-1) === "a" ? "b" : "a");
  await assert.rejects(
    visitors.require(
      new Request(config.publicWebOrigin, {
        headers: { Cookie: tampered },
      }),
    ),
    ApiError,
  );
  clock = 30 * 24 * 60 * 60 * 1000;
  await assert.rejects(visitors.require(request), ApiError);
  const digest = await visitors.digest("sample_contact", "private-input");
  assert.match(digest, /^[0-9a-f]{64}$/);
  assert.notEqual(digest, await visitors.digest("sample_visitor", "private-input"));
});

Deno.test("streaming body limits do not depend on Content-Length", async () => {
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      controller.enqueue(new Uint8Array(4));
      controller.enqueue(new Uint8Array(4));
      controller.close();
    },
  });
  await assert.rejects(readBytes({ headers: new Headers(), body }, 7), { status: 413 });
});
