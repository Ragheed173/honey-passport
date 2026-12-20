import assert from "node:assert/strict";
import { createApp } from "../supabase/functions/api/app.ts";
import { readBytes } from "../supabase/functions/api/bytes.ts";
import { normalizeAddress } from "../supabase/functions/api/clients.ts";
import { analyze, type ArmData } from "../supabase/functions/_shared/stats.ts";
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

const arm = (over: Partial<ArmData> = {}): ArmData => ({
  exposed: 100,
  requested: 10,
  trustN: 100,
  liftSum: 100,
  liftSumSquares: 200,
  ...over,
});

Deno.test("conversion posterior uses a uniform Beta prior and stays inside its interval", () => {
  const { arms } = analyze([arm({ exposed: 10, requested: 2 }), arm()], { draws: 4000 });
  assert.equal(arms[0].conversion.mean, 3 / 12);
  for (const { conversion } of arms) {
    assert.ok(conversion.low < conversion.mean && conversion.mean < conversion.high);
  }
  assert.ok(Math.abs(arms.reduce((sum, a) => sum + (a.conversion.probBest ?? 0), 0) - 1) < 1e-9);
});

Deno.test("a clearly better message is almost surely best, and a winner may be named", () => {
  const result = analyze([
    arm({ requested: 60 }),
    arm({ requested: 8, liftSum: 30, liftSumSquares: 120 }),
    arm({ requested: 10, liftSum: 40, liftSumSquares: 130 }),
  ]);
  assert.ok((result.arms[0].conversion.probBest ?? 0) > 0.99);
  assert.ok((result.arms[0].lift?.probBest ?? 0) > 0.99);
  assert.equal(result.conversionWinner, 0);
  assert.equal(result.liftWinner, 0);
  assert.equal(result.smallSample, false);
});

Deno.test("lift is the mean paired change with n - 1 variance", () => {
  const { arms } = analyze([arm({ trustN: 5, liftSum: 10, liftSumSquares: 26 }), arm()], {
    draws: 1000,
  });
  const lift = arms[0].lift!;
  assert.equal(lift.mean, 2);
  const error = Math.sqrt(1.5 / 5);
  assert.ok(Math.abs(lift.high - (2 + 1.96 * error)) < 1e-9);
  assert.ok(Math.abs(lift.low - (2 - 1.96 * error)) < 1e-9);
});

Deno.test("small samples and missing data never produce a winner", () => {
  const small = analyze([arm({ requested: 90, trustN: 12, liftSum: 60, liftSumSquares: 300 }), arm()]);
  assert.equal(small.smallSample, true);
  assert.equal(small.liftWinner, null);
  const empty = analyze([arm({ trustN: 1, liftSum: 3, liftSumSquares: 9 }), arm({ trustN: 0, liftSum: 0, liftSumSquares: 0 })]);
  assert.equal(empty.arms[0].lift, null);
  assert.equal(empty.arms[1].lift, null);
  assert.equal(empty.liftWinner, null);
  const onlyOne = analyze([arm(), arm({ trustN: 1, liftSum: 3, liftSumSquares: 9 })]);
  assert.ok(onlyOne.arms[0].lift);
  assert.equal(onlyOne.arms[0].lift?.probBest, null);
  const fewVisitors = analyze([arm({ exposed: 20, requested: 19 }), arm()]);
  assert.equal(fewVisitors.smallExposure, true);
  assert.equal(fewVisitors.conversionWinner, null);
});

Deno.test("results are deterministic for a seed and validate their input", () => {
  const input = [arm({ requested: 20 }), arm({ requested: 12 }), arm()];
  assert.deepEqual(analyze(input, { seed: 7 }), analyze(input, { seed: 7 }));
  assert.notDeepEqual(analyze(input, { seed: 7 }).arms[0].conversion.low,
    analyze(input, { seed: 8 }).arms[0].conversion.low);
  assert.throws(() => analyze([arm({ requested: 101 })]), RangeError);
  assert.throws(() => analyze([arm({ exposed: -1 })]), RangeError);
  assert.equal(analyze([arm()]).arms[0].conversion.probBest, 1);
});

const visitorCookie = async () => {
  const issued = await createVisitors(config).getOrCreate(new Request(config.publicWebOrigin));
  return issued.cookie!.split(";", 1)[0];
};
const exposureId = "50000000-0000-4000-8000-000000000001";

function trustRequest(body: unknown, cookie?: string) {
  return new Request(config.publicWebOrigin + "/api/v1/landing/trust", {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "Content-Type": "application/json",
      Origin: config.publicWebOrigin,
      ...(cookie ? { Cookie: cookie } : {}),
    },
  });
}

Deno.test("trust answers need the visitor cookie, a valid phase and a 1-7 score", async () => {
  const calls: Array<{ name: string; body: Record<string, unknown> }> = [];
  const app = createApp(config, async (url, init) => {
    const name = String(url).split("/rpc/")[1];
    calls.push({ name, body: JSON.parse(String(init?.body)) });
    return Response.json(name === "honey_check_api_limits" ? 0 : { phase: "before", recorded: true });
  });
  assert.equal((await app(trustRequest({ exposure_id: exposureId, phase: "before", score: 5 }))).status, 403);
  const cookie = await visitorCookie();
  for (const bad of [
    { exposure_id: exposureId, phase: "before", score: 0 },
    { exposure_id: exposureId, phase: "before", score: 8 },
    { exposure_id: exposureId, phase: "before", score: 4.5 },
    { exposure_id: exposureId, phase: "during", score: 4 },
    { exposure_id: exposureId, phase: "before", score: 4, note: "free text" },
  ]) {
    assert.equal((await app(trustRequest(bad, cookie))).status, 400, JSON.stringify(bad));
  }
  assert.equal(calls.filter(({ name }) => name === "honey_record_trust").length, 0);
  const ok = await app(trustRequest({ exposure_id: exposureId, phase: "before", score: 5 }, cookie));
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { recorded: true });
  const stored = calls.find(({ name }) => name === "honey_record_trust")!;
  assert.equal(stored.body.p_exposure_id, exposureId);
  assert.equal(stored.body.p_phase, "before");
  assert.equal(stored.body.p_score, 5);
  assert.match(String(stored.body.p_visitor_id), /^[0-9a-f-]{36}$/);
});

Deno.test("a repeated trust answer that differs maps to a conflict", async () => {
  const app = createApp(config, async (url) => {
    if (String(url).includes("honey_check_api_limits")) return Response.json(0);
    return Response.json({ code: "22023", message: "trust_before_conflict" }, { status: 400 });
  });
  const response = await app(trustRequest({ exposure_id: exposureId, phase: "before", score: 3 }, await visitorCookie()));
  assert.equal(response.status, 409);
});

Deno.test("staff trust metrics return aggregates and reject missing tokens", async () => {
  const row = {
    slot: "A", theme: "origin", unique_exposed: 40, unique_requesting: 6, n_trust: 31,
    mean_before: 3.2, mean_after: 4.6, lift_sum: 43, lift_sum_squares: 120,
  };
  const app = createApp(config, async (url) => {
    const target = String(url);
    if (target.includes("/auth/v1/user")) {
      return Response.json({ id: "10000000-0000-4000-8000-0000000000aa", role: "authenticated" });
    }
    return Response.json([row]);
  });
  const path = "/api/v1/staff/experiments/40000000-0000-4000-8000-000000000001/trust";
  assert.equal((await app(new Request(config.publicWebOrigin + path))).status, 401);
  const ok = await app(new Request(config.publicWebOrigin + path, {
    headers: { Authorization: "Bearer aaa.bbb.ccc" },
  }));
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), [row]);
});

Deno.test("a recorded scan returns how often the code was verified, an unknown one does not", async () => {
  const calls: string[] = [];
  const summary = { count: 6, first_on: "2026-12-01" };
  const app = createApp(config, async (input) => {
    const rpc = new URL(input instanceof Request ? input.url : String(input)).pathname.split("/").pop()!;
    calls.push(rpc);
    if (rpc === "honey_check_api_limits") return Response.json(0);
    if (rpc === "honey_record_scan") return Response.json(calls.length > 3 ? "unknown" : "previously_scanned");
    if (rpc === "honey_scan_summary") return Response.json(summary);
    throw new Error("unexpected call " + rpc);
  });
  const scan = (code: string) =>
    app(
      new Request(config.publicWebOrigin + "/api/v1/passports/scans", {
        method: "POST",
        body: JSON.stringify({ code, scan_id: crypto.randomUUID() }),
        headers: { "Content-Type": "application/json", Origin: config.publicWebOrigin },
      }),
    );
  const known = await scan("ab".repeat(24));
  assert.equal(known.status, 200);
  assert.deepEqual(await known.json(), { status: "previously_scanned", scans: summary });
  assert.deepEqual(calls, ["honey_check_api_limits", "honey_record_scan", "honey_scan_summary"]);
  calls.length = 0;
  calls.push("seen", "seen", "seen");
  const gone = await scan("cd".repeat(24));
  assert.deepEqual(await gone.json(), { status: "unknown" });
  assert.deepEqual(calls.slice(3), ["honey_check_api_limits", "honey_record_scan"]);
});

Deno.test("reviews need the visitor cookie, a scan ID, 1-5 stars and distinct known tags", async () => {
  const calls: Array<{ name: string; body: Record<string, unknown> }> = [];
  const summary = { count: 3, average: 4.33, tags: [{ tag: "thick", count: 2 }] };
  const app = createApp(config, async (url, init) => {
    const name = String(url).split("/rpc/")[1];
    calls.push({ name, body: JSON.parse(String(init?.body)) });
    if (name === "honey_check_api_limits") return Response.json(0);
    if (name === "honey_record_review" && calls.filter((c) => c.name === name).length > 1) {
      return Response.json({ code: "22023", message: "review_conflict" }, { status: 400 });
    }
    return Response.json(summary);
  });
  const reviewRequest = (body: unknown, cookie?: string) =>
    new Request(config.publicWebOrigin + "/api/v1/passports/reviews", {
      method: "POST",
      body: JSON.stringify(body),
      headers: {
        "Content-Type": "application/json",
        Origin: config.publicWebOrigin,
        ...(cookie ? { Cookie: cookie } : {}),
      },
    });
  const valid = { code: "AB".repeat(24), scan_id: crypto.randomUUID(), rating: 5, tags: ["thick"] };
  assert.equal((await app(reviewRequest(valid))).status, 403);
  const cookie = await visitorCookie();
  for (const bad of [
    { ...valid, rating: 0 },
    { ...valid, rating: 6 },
    { ...valid, rating: 4.5 },
    { ...valid, tags: ["sweet"] },
    { ...valid, tags: ["thick", "thick"] },
    { ...valid, tags: ["thick", "aroma", "natural", "rich_taste"] },
    { ...valid, comment: "free text" },
    { code: valid.code, rating: 5, tags: [] },
  ]) {
    assert.equal((await app(reviewRequest(bad, cookie))).status, 400, JSON.stringify(bad));
  }
  assert.equal((await app(reviewRequest({ ...valid, code: "not-a-code" }, cookie))).status, 400);
  assert.equal(calls.filter(({ name }) => name === "honey_record_review").length, 0);
  const ok = await app(reviewRequest(valid, cookie));
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { recorded: true, reviews: summary });
  const stored = calls.find(({ name }) => name === "honey_record_review")!;
  assert.equal(stored.body.p_code, "ab".repeat(24));
  assert.equal(stored.body.p_scan_id, valid.scan_id);
  assert.equal(stored.body.p_rating, 5);
  assert.deepEqual(stored.body.p_tags, ["thick"]);
  assert.match(String(stored.body.p_visitor_id), /^[0-9a-f-]{36}$/);
  assert.equal((await app(reviewRequest({ ...valid, rating: 2 }, cookie))).status, 409);
});

const askPassport = {
  status: "registered",
  producer: { name_ar: "نبع الصفا", name_en: "Naba" },
  batch: {
    number: "DEMO-001",
    product_name_ar: "عسل السدر",
    origin_ar: "فلسطين",
    harvested_on: "2026-09-01",
    packed_on: "2026-09-14",
    notes_ar: null,
  },
  scans: { count: 2, first_on: "2026-12-01" },
  reviews: { count: 3, average: 4.5, tags: [] },
  attachments: [{ kind: "photo", content_type: "image/png", object_path: "secret/internal/path.png" }],
};

function askRequest(question: string) {
  return new Request(config.publicWebOrigin + "/api/v1/passports/ask", {
    method: "POST",
    body: JSON.stringify({ code: "de".repeat(24), question }),
    headers: { "Content-Type": "application/json", Origin: config.publicWebOrigin },
  });
}

Deno.test("passport assistant is off without a key and never calls a model", async () => {
  let modelCalls = 0;
  const app = createApp(config, (input) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("honey_get_passport")) return Promise.resolve(Response.json(askPassport));
    if (url.includes("chat/completions")) modelCalls += 1;
    return Promise.resolve(Response.json(0));
  });
  const response = await app(askRequest("متى تم الحصاد؟"));
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error.code, "assistant_unavailable");
  assert.equal(modelCalls, 0);
});

Deno.test("passport assistant sends only whitelisted passport facts and returns the answer", async () => {
  let sent = "";
  const app = createApp(
    {
      ...config,
      assistant: { apiKey: "model-key", baseUrl: "https://model.example/v1", model: "test-model" },
    },
    async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("honey_get_passport")) return Response.json(askPassport);
      if (url === "https://model.example/v1/chat/completions") {
        sent = String(init?.body);
        assert.equal(new Headers(init?.headers).get("authorization"), "Bearer model-key");
        return Response.json({ choices: [{ message: { content: " حُصد في ١ سبتمبر. " } }] });
      }
      return Response.json(0);
    },
  );
  const response = await app(askRequest("متى تم الحصاد؟"));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { answer: "حُصد في ١ سبتمبر." });
  assert.match(sent, /DEMO-001/);
  assert.doesNotMatch(sent, /secret\/internal/);
  assert.doesNotMatch(sent, /attachments/);
  assert.ok(JSON.parse(sent).messages.at(-1).content === "متى تم الحصاد؟");
});

Deno.test("passport assistant hides model failures behind one stable error", async () => {
  const app = createApp(
    { ...config, assistant: { apiKey: "k", baseUrl: "https://model.example/v1", model: "m" } },
    async (input) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("honey_get_passport")) return Response.json(askPassport);
      if (url.includes("chat/completions")) return new Response("quota exceeded: key k", { status: 429 });
      return Response.json(0);
    },
  );
  const response = await app(askRequest("ما المنشأ؟"));
  assert.equal(response.status, 503);
  const body = JSON.stringify(await response.json());
  assert.match(body, /assistant_unavailable/);
  assert.doesNotMatch(body, /quota|key k/);
});

Deno.test("passport assistant refuses unknown codes without calling a model", async () => {
  let modelCalls = 0;
  const app = createApp(
    { ...config, assistant: { apiKey: "k", baseUrl: "https://model.example/v1", model: "m" } },
    async (input) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("honey_get_passport")) return Response.json({ status: "unknown" });
      if (url.includes("chat/completions")) modelCalls += 1;
      return Response.json(0);
    },
  );
  const response = await app(askRequest("ما المنشأ؟"));
  assert.equal(response.status, 200);
  assert.match((await response.json()).answer, /لا يوجد جواز/);
  assert.equal(modelCalls, 0);
});
