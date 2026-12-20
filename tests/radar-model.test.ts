import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  alertLevel, appendBlips, blipLifetimeMs, blipsFromDelta, demoKind, maxBlips, placeBlip, repeatShare,
} from "../web/src/features/radar/radar-model.ts";

test("growth in the real counters becomes one blip per scan, first scans before repeats", () => {
  const blips = blipsFromDelta({ first: 2, repeat: 0 }, { first: 4, repeat: 1 }, 10, 1000);
  assert.deepEqual(blips.map((blip) => [blip.id, blip.kind]), [[10, "first"], [11, "first"], [12, "repeat"]]);
});

test("counters that go backwards or stay put produce no blips", () => {
  assert.equal(blipsFromDelta({ first: 5, repeat: 5 }, { first: 1, repeat: 0 }, 1, 0).length, 0);
  assert.equal(blipsFromDelta({ first: 5, repeat: 5 }, { first: 5, repeat: 5 }, 1, 0).length, 0);
});

test("one poll cannot flood the display", () => {
  const blips = blipsFromDelta({ first: 0, repeat: 0 }, { first: 500, repeat: 500 }, 1, 0);
  assert.equal(blips.length, 24);
});

test("blips stay inside the dial and the feed is bounded", () => {
  for (let id = 1; id < 500; id += 1) {
    const blip = placeBlip(id, "first", 0);
    assert.ok(blip.angle >= 0 && blip.angle < 360);
    assert.ok(blip.distance >= 0.28 && blip.distance <= 0.92);
  }
  const many = Array.from({ length: maxBlips + 20 }, (_, i) => placeBlip(i + 1, "first", 0));
  assert.equal(appendBlips([], many).length, maxBlips);
});

test("newest blips come first", () => {
  const old = placeBlip(1, "first", 0);
  const fresh = [placeBlip(2, "first", 1), placeBlip(3, "repeat", 1)];
  assert.deepEqual(appendBlips([old], fresh).map((blip) => blip.id), [3, 2, 1]);
});

test("repeat share is null before the first scan", () => {
  assert.equal(repeatShare({ first: 0, repeat: 0 }), null);
  assert.equal(repeatShare({ first: 3, repeat: 1 }), 0.25);
});

test("alert level follows the age of repeat scans", () => {
  const first = placeBlip(1, "first", 0);
  const repeat = placeBlip(2, "repeat", 0);
  assert.equal(alertLevel([], 0), "calm");
  assert.equal(alertLevel([first], 1000), "calm");
  assert.equal(alertLevel([repeat], 1000), "alarm");
  assert.equal(alertLevel([repeat], 8000), "watch");
  assert.equal(alertLevel([repeat], blipLifetimeMs + 1), "calm");
});

test("the demo script shows copies after genuine first scans", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 7].map(demoKind), ["first", "first", "first", "repeat", "first", "repeat"]);
});
