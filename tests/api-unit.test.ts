import assert from "node:assert/strict";
import { createApp } from "../supabase/functions/api/app.ts";
import { readBytes } from "../supabase/functions/api/bytes.ts";
import { normalizeAddress } from "../supabase/functions/api/clients.ts";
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

const proxySecret = new Uint8Array(32).fill(9);

async function proxyHeaders(address: string, secret = proxySecret): Promise<HeadersInit> {
  const key = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`client-ip:v1:${address}`));
  return {
    "Content-Type": "application/json",
    "x-honey-client-ip": address,
    "x-honey-client-sig": Array.from(new Uint8Array(signature), (b) => b.toString(16).padStart(2, "0")).join(""),
  };
}

type Check = { scope: string; key_hash: string; max_hits: number };

async function throttleChecks(headers: HeadersInit): Promise<Check[]> {
  let checks: Check[] = [];
  const app = createApp({ ...config, proxySecret }, async (_url, init) => {
    checks = JSON.parse(String(init?.body)).p_checks;
    return Response.json(0);
  });
  const response = await app(
    new Request(config.publicWebOrigin + "/api/v1/passports/lookup", {
      method: "POST",
      body: JSON.stringify({ code: "invalid" }),
      headers,
    }),
  );
  assert.equal(response.status, 200);
  return checks;
}

Deno.test("throttling keys each verified client and spends the global budget last", async () => {
  const visitors = createVisitors(config);
  const first = await throttleChecks(await proxyHeaders("203.0.113.7"));
  assert.deepEqual(first.map((check) => check.scope), ["lookup_client", "lookup_global"]);
  assert.equal(first[0].key_hash, await visitors.digest("lookup_client", "203.0.113.7"));
  const second = await throttleChecks(await proxyHeaders("203.0.113.8"));
  assert.notEqual(second[0].key_hash, first[0].key_hash);
});

Deno.test("unverified client addresses share one bucket and cannot pick another's", async () => {
  const visitors = createVisitors(config);
  const direct = await visitors.digest("lookup_client", "direct");
  const forged = await throttleChecks({
    "Content-Type": "application/json",
    "x-honey-client-ip": "203.0.113.7",
    "x-honey-client-sig": "0".repeat(64),
  });
  assert.equal(forged[0].key_hash, direct);
  const wrongSecret = await throttleChecks(await proxyHeaders("203.0.113.7", new Uint8Array(32).fill(1)));
  assert.equal(wrongSecret[0].key_hash, direct);
  const bare = await throttleChecks({ "Content-Type": "application/json" });
  assert.equal(bare[0].key_hash, direct);
});

Deno.test("without a proxy secret only the global budget applies", async () => {
  let checks: Check[] = [];
  const app = createApp(config, async (_url, init) => {
    checks = JSON.parse(String(init?.body)).p_checks;
    return Response.json(0);
  });
  await app(
    new Request(config.publicWebOrigin + "/api/v1/passports/lookup", {
      method: "POST",
      body: JSON.stringify({ code: "invalid" }),
      headers: { "Content-Type": "application/json" },
    }),
  );
  assert.deepEqual(checks.map((check) => check.scope), ["lookup_global"]);
});

Deno.test("client addresses are reduced to what a client cannot cheaply rotate", () => {
  assert.equal(normalizeAddress("203.0.113.7"), "203.0.113.7");
  assert.equal(normalizeAddress("::ffff:203.0.113.7"), "203.0.113.7");
  assert.equal(normalizeAddress("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), "2001:db8:1:2::/64");
  assert.equal(normalizeAddress("2001:DB8::1"), "2001:db8:0:0::/64");
  assert.equal(normalizeAddress("::1"), "0:0:0:0::/64");
  for (const bad of ["", "256.1.1.1", "1.2.3", "1.2.3.4.5", "2001:db8::1::2", "abc", "1:2:3:4:5:6:7", "g::1"]) {
    assert.equal(normalizeAddress(bad), null, bad);
  }
});
