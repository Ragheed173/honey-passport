// Pure, dependency-free statistics for the message experiment. The Edge API tests and the
// website import this one module, so the dashboard never re-implements the numbers.

export interface ArmData {
  /** Visitors who saw the message. */
  exposed: number;
  /** Visitors who requested a sample. */
  requested: number;
  /** Visitors with both a before and an after trust score. */
  trustN: number;
  /** Sum of (after - before) over those visitors. */
  liftSum: number;
  /** Sum of squares of (after - before) over those visitors. */
  liftSumSquares: number;
}

export interface Interval {
  mean: number;
  low: number;
  high: number;
  /** Posterior probability that this arm is the best, or null when it cannot be computed. */
  probBest: number | null;
}

export interface ArmAnalysis {
  conversion: Interval;
  /** Mean trust change on the 1-7 scale. Null until the arm has at least two paired answers. */
  lift: (Interval & { n: number }) | null;
}

export interface Analysis {
  arms: ArmAnalysis[];
  /** Some arm has fewer than `minTrustResponses` paired trust answers. */
  smallSample: boolean;
  /** Some arm has been seen by fewer than `minTrustResponses` visitors. */
  smallExposure: boolean;
  /** Index of the arm that is clearly best on trust lift, or null. Never set for small samples. */
  liftWinner: number | null;
  /** Index of the arm that is clearly best on conversion, or null. Never set for small samples. */
  conversionWinner: number | null;
}

export interface Options {
  draws?: number;
  seed?: number;
  /** Paired answers (and visitors) per arm needed before a winner may be named. */
  minTrustResponses?: number;
  /** Posterior probability of being best that counts as clearly best. */
  winnerProbability?: number;
}

type Random = () => number;

function mulberry32(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(random: Random): number {
  let u = 0;
  while (u === 0) u = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
}

// Marsaglia and Tsang. Valid for shape >= 1, which every Beta(1 + k, 1 + m) posterior satisfies.
function gamma(shape: number, random: Random): number {
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = normal(random);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = random();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) {
      return d * v;
    }
  }
}

function beta(a: number, b: number, random: Random): number {
  const x = gamma(a, random);
  const y = gamma(b, random);
  return x / (x + y);
}

function quantile(sorted: number[], q: number): number {
  const position = q * (sorted.length - 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

function shareBest(samples: number[][]): number[] {
  const wins = samples.map(() => 0);
  const draws = samples[0].length;
  for (let draw = 0; draw < draws; draw += 1) {
    let best = 0;
    for (let arm = 1; arm < samples.length; arm += 1) {
      if (samples[arm][draw] > samples[best][draw]) best = arm;
    }
    wins[best] += 1;
  }
  return wins.map((count) => count / draws);
}

function nonNegativeInteger(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 0) throw new RangeError(`${name} must be a non-negative integer.`);
  return value;
}

export function analyze(data: ArmData[], options: Options = {}): Analysis {
  const draws = options.draws ?? 20_000;
  const minimum = options.minTrustResponses ?? 30;
  const clear = options.winnerProbability ?? 0.95;
  const random = mulberry32(options.seed ?? 20_260_101);
  for (const arm of data) {
    nonNegativeInteger(arm.exposed, "exposed");
    nonNegativeInteger(arm.requested, "requested");
    nonNegativeInteger(arm.trustN, "trustN");
    if (arm.requested > arm.exposed) throw new RangeError("requested cannot exceed exposed.");
  }

  const conversionDraws = data.map((arm) => {
    const successes = 1 + arm.requested;
    const failures = 1 + arm.exposed - arm.requested;
    return Array.from({ length: draws }, () => beta(successes, failures, random));
  });
  const conversionBest = data.length > 1 ? shareBest(conversionDraws) : [1];

  const lifts = data.map((arm) => {
    if (arm.trustN < 2) return null;
    const mean = arm.liftSum / arm.trustN;
    const variance = Math.max(0, (arm.liftSumSquares - arm.trustN * mean * mean) / (arm.trustN - 1));
    const error = Math.sqrt(variance / arm.trustN);
    return { n: arm.trustN, mean, error };
  });
  const usable = lifts.flatMap((lift, index) => lift ? [index] : []);
  const liftDraws = new Map(usable.map((index) => {
    const lift = lifts[index]!;
    return [index, Array.from({ length: draws }, () => lift.mean + lift.error * normal(random))];
  }));
  const liftShares = usable.length > 1
    ? shareBest(usable.map((index) => liftDraws.get(index)!))
    : [];

  const arms = data.map((arm, index): ArmAnalysis => {
    const sorted = [...conversionDraws[index]].sort((a, b) => a - b);
    const conversion = {
      mean: (1 + arm.requested) / (2 + arm.exposed),
      low: quantile(sorted, 0.025),
      high: quantile(sorted, 0.975),
      probBest: conversionBest[index],
    };
    const lift = lifts[index];
    if (!lift) return { conversion, lift: null };
    const position = usable.indexOf(index);
    return {
      conversion,
      lift: {
        n: lift.n,
        mean: lift.mean,
        low: lift.mean - 1.96 * lift.error,
        high: lift.mean + 1.96 * lift.error,
        probBest: usable.length > 1 ? liftShares[position] : null,
      },
    };
  });

  const smallSample = data.some((arm) => arm.trustN < minimum);
  const smallExposure = data.some((arm) => arm.exposed < minimum);
  const winner = (probabilities: Array<number | null>, blocked: boolean) => {
    if (blocked || data.length < 2) return null;
    const index = probabilities.findIndex((value) => value !== null && value >= clear);
    return index >= 0 ? index : null;
  };
  return {
    arms,
    smallSample,
    smallExposure,
    liftWinner: winner(arms.map((arm) => arm.lift?.probBest ?? null), smallSample),
    conversionWinner: winner(arms.map((arm) => arm.conversion.probBest), smallExposure),
  };
}
