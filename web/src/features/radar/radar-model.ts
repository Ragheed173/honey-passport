/**
 * Pure model for the live scan radar. The radar never invents data in live mode:
 * it only turns growth in the producer's real scan counters into blips.
 */

export type BlipKind = 'first' | 'repeat';

export type Blip = {
  id: number;
  kind: BlipKind;
  /** Degrees clockwise from the top of the radar, 0-359. */
  angle: number;
  /** Distance from the centre as a fraction of the radius, 0.25-0.95. */
  distance: number;
  at: number;
  /** Optional label, only ever set by the demo simulator. */
  place?: string;
};

export type Totals = { first: number; repeat: number };

/** Keeps the feed and the radar light on a long-running wall display. */
export const maxBlips = 60;

/** Blips fade from the radar after this long. */
export const blipLifetimeMs = 12_000;

const golden = 137.508;

/** Spread blips evenly around the dial without randomness, so tests and replays are stable. */
export function placeBlip(id: number, kind: BlipKind, at: number, place?: string): Blip {
  const angle = (id * golden) % 360;
  const ring = (id * 0.618033988749895) % 1;
  return { id, kind, angle, distance: 0.28 + ring * 0.64, at, place };
}

/**
 * Turns the change between two readings of the real counters into new blips.
 * A reading that goes backwards (a new period, a different producer) produces none.
 */
export function blipsFromDelta(
  before: Totals, after: Totals, nextId: number, at: number,
): Blip[] {
  const first = Math.max(0, after.first - before.first);
  const repeat = Math.max(0, after.repeat - before.repeat);
  const blips: Blip[] = [];
  let id = nextId;
  // Cap one poll's burst so a reconnect after a long gap cannot flood the display.
  for (let i = 0; i < Math.min(first, 12); i += 1) blips.push(placeBlip(id++, 'first', at));
  for (let i = 0; i < Math.min(repeat, 12); i += 1) blips.push(placeBlip(id++, 'repeat', at));
  return blips;
}

export function appendBlips(blips: Blip[], added: Blip[]): Blip[] {
  return [...added.reverse(), ...blips].slice(0, maxBlips);
}

/** Share of scans that were repeats, or null before any scan. */
export function repeatShare({ first, repeat }: Totals): number | null {
  const total = first + repeat;
  return total === 0 ? null : repeat / total;
}

export type Alert = 'calm' | 'watch' | 'alarm';

/** Alarm if the latest blip is a repeat in the last few seconds; watch if any repeat is on screen. */
export function alertLevel(blips: Blip[], now: number): Alert {
  const live = blips.filter((blip) => now - blip.at < blipLifetimeMs);
  if (live.some((blip) => blip.kind === 'repeat' && now - blip.at < 5_000)) return 'alarm';
  return live.some((blip) => blip.kind === 'repeat') ? 'watch' : 'calm';
}

/** Demo-only cities. They label simulated blips and are never shown in live mode. */
export const demoPlaces = [
  'الدوحة', 'الريان', 'الوكرة', 'الخور', 'لوسيل', 'أم صلال', 'الشمال', 'الشحانية',
] as const;

/**
 * Deterministic demo script: a jar is verified for the first time, then a copied label
 * shows up and is scanned again. Index n gives the n-th simulated scan.
 */
export function demoKind(n: number): BlipKind {
  return n % 4 === 3 ? 'repeat' : 'first';
}

export function demoBlip(n: number, at: number): Blip {
  return placeBlip(n + 1, demoKind(n), at, demoPlaces[n % demoPlaces.length]);
}
