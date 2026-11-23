import type { GraphRange } from '../types';

export interface Point { x: number; y: number }
export interface SampleOptions {
  pixelWidth?: number;
  pixelHeight?: number;
  /** Known excluded x coordinates, including transformed singularities. */
  breaks?: number[];
  /** Evaluator-call budget, also bounding the number of returned sample points. */
  maxPoints?: number;
}
export interface Marker extends Point {
  kind: 'root' | 'yint' | 'max' | 'min' | 'inflect' | 'corner';
  label: string;
}
export interface Tangent extends Point { slope: number; intercept: number }

type Evaluator = (x: number) => number;
type Node = { points: Point[]; depth: number };
const DEFAULT_BUDGET = 4096;
const MAX_BUDGET = 16384;
const EPS = Number.EPSILON;

function dimension(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) ? Math.max(64, Math.min(4096, value!)) : fallback;
}
function budgetFor(options: SampleOptions): number {
  const value = options.maxPoints;
  return Number.isFinite(value) ? Math.max(0, Math.min(MAX_BUDGET, Math.floor(value!))) : DEFAULT_BUDGET;
}
function validRange(range: GraphRange): boolean {
  return [range.xmin, range.xmax, range.ymin, range.ymax].every(Number.isFinite)
    && Number.isFinite(range.xmax - range.xmin) && range.xmax > range.xmin
    && Number.isFinite(range.ymax - range.ymin) && range.ymax > range.ymin;
}
function safe(evaluator: Evaluator, x: number): number {
  try {
    const y = evaluator(x);
    return typeof y === 'number' && Number.isFinite(y) ? y : NaN;
  } catch { return NaN; }
}
function bounded(evaluator: Evaluator, limit: number) {
  const cache = new Map<number, number>();
  let calls = 0;
  return {
    evaluate(x: number): number {
      if (!Number.isFinite(x)) return NaN;
      const cached = cache.get(x);
      if (cached !== undefined) return cached;
      if (calls >= limit) return NaN;
      calls++;
      const y = safe(evaluator, x);
      cache.set(x, y);
      return y;
    },
    remaining: () => limit - calls,
  };
}
function mix(a: number, b: number, t: number): number { return a + (b - a) * t; }

/** Perpendicular screen-space error; a steep straight line has zero error. */
function screenError(points: Point[], sx: number, sy: number): number {
  const a = points[0];
  const b = points[4];
  const dx = (b.x - a.x) * sx;
  const dy = (b.y - a.y) * sy;
  const length = Math.hypot(dx, dy);
  if (!Number.isFinite(length)) return Infinity;
  if (length === 0) return 0;
  return Math.max(...points.slice(1, 4).map((p) =>
    Math.abs((p.x - a.x) * sx * (dy / length) - (p.y - a.y) * sy * (dx / length))));
}

/**
 * A localized, non-converging increment requires investigation, NOT an immediate
 * y-jump rejection. Equal large increments (steep continuous lines) are safe.
 * Normalized differences avoid overflowing when finite y values are enormous.
 */
function jumpEvidence(points: Point[], visibleDelta: number): { suspect: boolean; edge: number } {
  const scale = Math.max(1, ...points.map((p) => Math.abs(p.y)));
  const differences = points.slice(1).map((p, i) => p.y / scale - points[i].y / scale);
  const sizes = differences.map(Math.abs);
  const biggest = Math.max(...sizes);
  const edge = sizes.indexOf(biggest);
  const total = sizes.reduce((sum, v) => sum + v, 0);
  if (biggest === 0 || biggest * scale <= visibleDelta) return { suspect: false, edge };
  const opposite = differences.some((d, i) => i !== edge && d * differences[edge] < 0);
  const concentration = biggest / total;
  const directions = differences.filter((d) => d !== 0).map(Math.sign);
  const reversals = directions.slice(1).filter((s, i) => s !== directions[i]).length;
  // A pole can produce one enormous probe value and two almost equal increments:
  // its crossing need not exceed 55% of total variation. A smooth simple vertex
  // has only one reversal, while an interior pole spike has two.
  const second = differences.slice(1).map((d, i) => d - differences[i]);
  const mixedCurvature = second.some((d) => d > 0) && second.some((d) => d < 0);
  return { suspect: concentration > 0.82 || (opposite && concentration > 0.55)
    || (reversals >= 2 && concentration > 0.4)
    || (opposite && mixedCurvature && concentration > 0.45), edge };
}

function windowsFor(range: GraphRange, options: SampleOptions, width: number): Array<[number, number]> {
  const span = range.xmax - range.xmin;
  // Every supplied excluded coordinate is respected; evaluation work is bounded separately.
  const breaks = [...new Set((options.breaks ?? []).filter((x) =>
    Number.isFinite(x) && x >= range.xmin && x <= range.xmax))].sort((a, b) => a - b);
  const windows: Array<[number, number]> = [];
  let cursor = range.xmin;
  for (const x of breaks) {
    const gap = Math.max(span / width * 0.025, Math.abs(x) * EPS * 32, span * EPS * 32);
    const end = Math.max(range.xmin, x - gap);
    if (end > cursor) windows.push([cursor, end]);
    cursor = Math.max(cursor, Math.min(range.xmax, x + gap));
  }
  if (cursor < range.xmax) windows.push([cursor, range.xmax]);
  return windows;
}

/**
 * Adaptive finite polylines, in mathematical coordinates (not SVG coordinates).
 * Quarter and midpoint probes detect curvature missed by midpoint-only sampling.
 * Known breaks receive explicit gaps. Unknown jumps/poles are refined and their
 * unresolved crossing edge is omitted. No finite sampler can certify arbitrary
 * black-box continuity or discover features narrower than all its probes.
 *
 * Cost: at most maxPoints evaluator calls (default 4096, hard ceiling 16384),
 * depth <= 22, and a bounded breadth-first refinement queue. At budget exhaustion
 * smooth intervals degrade in accuracy; suspected discontinuities retain gaps.
 */
export function sampleCurve(evaluator: Evaluator, range: GraphRange, options: SampleOptions = {}): Point[][] {
  if (!validRange(range)) return [];
  const budget = budgetFor(options);
  if (budget === 0) return [];
  const width = dimension(options.pixelWidth, 800);
  const height = dimension(options.pixelHeight, 600);
  const span = range.xmax - range.xmin;
  const sy = height / (range.ymax - range.ymin);
  const sx = width / span;
  const probe = bounded(evaluator, budget);
  const pieces: Point[][] = [];
  const queue: Node[] = [];
  const minimumWidth = Math.max(span / (width * 65536), span * EPS * 64);
  const visibleDelta = (range.ymax - range.ymin) / height * 0.5;
  const point = (x: number): Point => ({ x, y: probe.evaluate(x) });
  const node = (a: number, b: number, depth: number): Node => ({
    points: [point(a), point(mix(a, b, 0.25)), point(mix(a, b, 0.5)), point(mix(a, b, 0.75)), point(b)], depth,
  });
  const targetCells = Math.max(1, Math.min(128, Math.floor(budget / 8), Math.ceil(width / 16)));
  for (const [a, b] of windowsFor(range, options, width)) {
    const cells = Math.max(1, Math.ceil(targetCells * (b - a) / span));
    for (let i = 0; i < cells; i++) queue.push(node(mix(a, b, i / cells), mix(a, b, (i + 1) / cells), 0));
  }

  function finish(points: Point[], forbiddenEdge = -1) {
    let group: Point[] = [];
    points.forEach((p, i) => {
      if (!Number.isFinite(p.y)) {
        if (group.length) pieces.push(group);
        group = [];
      } else {
        if (i > 0 && i - 1 === forbiddenEdge) {
          if (group.length) pieces.push(group);
          group = [];
        }
        group.push(p);
      }
    });
    if (group.length) pieces.push(group);
  }

  for (let cursor = 0; cursor < queue.length; cursor++) {
    const current = queue[cursor];
    const { points, depth } = current;
    const finite = points.every((p) => Number.isFinite(p.y));
    if (points.every((p) => !Number.isFinite(p.y))) continue;
    const jump = finite ? jumpEvidence(points, visibleDelta) : { suspect: false, edge: -1 };
    const error = finite ? screenError(points, sx, sy) : Infinity;
    const refine = !finite || jump.suspect || error > 0.65;
    if (refine && depth < 22 && points[4].x - points[0].x > minimumWidth && probe.remaining() >= 4) {
      const middle = points[2].x;
      queue.push(node(points[0].x, middle, depth + 1), node(middle, points[4].x, depth + 1));
    } else finish(points, jump.suspect ? jump.edge : -1);
  }

  pieces.sort((a, b) => a[0].x - b[0].x);
  const segments: Point[][] = [];
  for (const piece of pieces) {
    const last = segments[segments.length - 1];
    const end = last?.[last.length - 1];
    if (end && end.x === piece[0].x && end.y === piece[0].y) last.push(...piece.slice(1));
    else segments.push(piece);
  }
  return segments;
}

interface LocalShape { kind: 'smooth' | 'corner'; slope: number }
/** Shrinking one-sided secants distinguish a converging derivative from a cusp/jump. */
function localShape(evaluate: Evaluator, x: number, h: number): LocalShape | undefined {
  const y = evaluate(x);
  if (!Number.isFinite(y) || !Number.isFinite(h) || h <= 0 || x + h === x || x - h === x) return undefined;
  const left: number[] = [];
  const right: number[] = [];
  let magnitude = Math.max(1, Math.abs(y));
  for (let i = 0; i < 5; i++) {
    const step = h / 2 ** i;
    const a = evaluate(x - step);
    const b = evaluate(x + step);
    if (![a, b].every(Number.isFinite) || x + step === x || x - step === x) return undefined;
    magnitude = Math.max(magnitude, Math.abs(a), Math.abs(b));
    left.push((y - a) / step);
    right.push((b - y) / step);
  }
  if (![...left, ...right].every(Number.isFinite)) return undefined;
  const centers = left.map((v, i) => (v + right[i]) / 2);
  const gaps = left.map((v, i) => Math.abs(v - right[i]));
  const scale = Math.max(1, Math.abs(left[4]), Math.abs(right[4]));
  const noise = magnitude * EPS * 64 / (h / 16);
  // If subtraction has lost almost all the signal, prefer no numerical claim.
  if (noise > scale * 0.02) return undefined;
  const tolerance = scale * 2e-5 + noise;
  const centralStable = Math.abs(centers[4] - centers[3]) <= Math.max(tolerance, Math.abs(centers[1] - centers[0]) * 0.15);
  const sidesStable = Math.abs(left[4] - left[3]) <= scale * 0.015 + noise
    && Math.abs(right[4] - right[3]) <= scale * 0.015 + noise;
  if (gaps[4] > tolerance && gaps[4] >= gaps[0] * 0.7 && sidesStable) return { kind: 'corner', slope: centers[4] };
  if (!centralStable || (gaps[4] > tolerance && gaps[4] > gaps[0] * 0.2)) return undefined;
  const slope = centers[4] + (centers[4] - centers[3]) / 3;
  return Number.isFinite(slope) ? { kind: 'smooth', slope } : undefined;
}

/** A finite numerical tangent only where shrinking two-sided probes agree. */
export function tangentAt(evaluator: Evaluator, x: number): Tangent | undefined {
  if (!Number.isFinite(x)) return undefined;
  const probe = bounded(evaluator, 16);
  const y = probe.evaluate(x);
  const shape = localShape(probe.evaluate, x, Math.max(1, Math.abs(x)) * 1e-4);
  if (!shape || shape.kind !== 'smooth') return undefined;
  const intercept = y - shape.slope * x;
  return Number.isFinite(intercept) ? { x, y, slope: shape.slope, intercept } : undefined;
}

function sign(value: number, noise: number): number { return Math.abs(value) <= noise ? 0 : Math.sign(value); }
function valueNoise(values: number[], spanY: number): number {
  return Math.max(1, ...values.map(Math.abs)) * EPS * 128 + spanY * 1e-12;
}

/** Bracketed roots must REDUCE the function residual: a pole is not a zero. */
function refineRoot(evaluate: Evaluator, a: Point, b: Point): Point | undefined {
  if (a.y === 0) return a;
  if (b.y === 0) return b;
  if (Math.sign(a.y) === Math.sign(b.y)) return undefined;
  const initial = Math.min(Math.abs(a.y), Math.abs(b.y));
  let best = Math.abs(a.y) < Math.abs(b.y) ? a : b;
  let left = a;
  let right = b;
  for (let i = 0; i < 48; i++) {
    const x = mix(left.x, right.x, 0.5);
    if (x === left.x || x === right.x) break;
    const y = evaluate(x);
    if (!Number.isFinite(y)) return undefined;
    const candidate = { x, y };
    if (Math.abs(y) < Math.abs(best.y)) best = candidate;
    if (y === 0) return candidate;
    if (Math.sign(left.y) === Math.sign(y)) left = candidate;
    else right = candidate;
  }
  const absoluteTolerance = Math.max(1, Math.abs(a.y), Math.abs(b.y)) * 1e-10;
  const roundoffTolerance = Math.max(1, Math.abs(a.y), Math.abs(b.y)) * EPS * 128;
  // A bracket endpoint may already be a root to machine precision (e.g. sin(nπ)).
  // It cannot reduce an already-roundoff-sized residual another 1e5 times.
  return Math.abs(best.y) <= absoluteTolerance && (initial <= roundoffTolerance || Math.abs(best.y) < initial * 1e-5) ? best : undefined;
}

/** Golden refinement keeps the best evaluated point, including exact sampled vertices. */
function refineExtremum(evaluate: Evaluator, left: number, right: number, seed: Point, direction: number): Point | undefined {
  let best = seed;
  let a = left;
  let b = right;
  const ratio = (Math.sqrt(5) - 1) / 2;
  let c = b - ratio * (b - a);
  let d = a + ratio * (b - a);
  let fc = evaluate(c);
  let fd = evaluate(d);
  for (let i = 0; i < 38; i++) {
    if (![fc, fd].every(Number.isFinite)) return undefined;
    if (direction * fc < direction * best.y) best = { x: c, y: fc };
    if (direction * fd < direction * best.y) best = { x: d, y: fd };
    if (direction * fc <= direction * fd) {
      b = d; d = c; fd = fc; c = b - ratio * (b - a); fc = evaluate(c);
    } else {
      a = c; c = d; fc = fd; d = a + ratio * (b - a); fd = evaluate(d);
    }
  }
  return best;
}

/**
 * Conservative visible numerical features; not symbolic/exhaustive mathematics.
 * Constant/linear noise is ignored, candidate extrema and inflections are refined
 * and verified at smaller scales, and nonsmooth extrema are labeled corners.
 * Tangential roots are reported only when an actual evaluation is exactly zero:
 * a merely small minimum is deliberately NOT evidence of a root.
 * The entire analysis shares a maxPoints evaluator-call budget; detected markers are not truncated.
 */
export function analyseCurve(evaluator: Evaluator, range: GraphRange, prefix: string, options: SampleOptions = {}): Marker[] {
  if (!validRange(range)) return [];
  const budget = budgetFor(options);
  const probe = bounded(evaluator, budget);
  const evaluate = probe.evaluate;
  const spanX = range.xmax - range.xmin;
  const spanY = range.ymax - range.ymin;
  const markers: Marker[] = [];
  const knownBreaks = (options.breaks ?? []).filter(Number.isFinite);
  const add = (p: Point, kind: Marker['kind']) => {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < range.xmin || p.x > range.xmax
      || p.y < range.ymin || p.y > range.ymax) return;
    if (knownBreaks.some((x) => Math.abs(x - p.x) <= Math.max(spanX, Math.abs(x)) * EPS * 64)) return;
    if (markers.some((m) => m.kind === kind && Math.abs(m.x - p.x) <= spanX * 1e-5)) return;
    markers.push({ ...p, kind, label: '' });
  };
  if (range.xmin <= 0 && range.xmax >= 0) add({ x: 0, y: evaluate(0) }, 'yint');
  if (budget < 96) return markers.map((m) => ({ ...m, label: `${prefix}Y` }));

  const segments = sampleCurve(evaluate, range, { ...options, maxPoints: Math.max(32, Math.floor(budget * 0.35)) });
  const connected = (a: number, b: number) => segments.some((segment) =>
    segment.length > 1 && segment[0].x <= a && segment[segment.length - 1].x >= b);
  const count = Math.max(16, Math.min(240, Math.floor(budget / 12), Math.ceil(dimension(options.pixelWidth, 800) / 4)));
  const dx = spanX / count;
  const samples: Point[] = Array.from({ length: count + 1 }, (_, i) => {
    const x = mix(range.xmin, range.xmax, i / count);
    return { x, y: evaluate(x) };
  });

  for (let i = 0; i <= count && probe.remaining() > 12; i++) {
    const p = samples[i];
    if (!Number.isFinite(p.y)) continue;
    if (p.y === 0) {
      const neighbors = [samples[i - 1], samples[i + 1]].filter((q): q is Point => !!q && Number.isFinite(q.y));
      // An interval/plateau of zeros is not hundreds of isolated intercepts.
      if (neighbors.length && neighbors.every((q) => q.y !== 0 && connected(Math.min(q.x, p.x), Math.max(q.x, p.x)))) add(p, 'root');
    }
    const q = samples[i + 1];
    if (q && Number.isFinite(q.y) && p.y !== 0 && q.y !== 0 && Math.sign(p.y) !== Math.sign(q.y) && connected(p.x, q.x)) {
      const root = refineRoot(evaluate, p, q);
      if (root) {
        const h = Math.min(dx / 8, root.x - range.xmin, range.xmax - root.x);
        const shape = localShape(evaluate, root.x, h);
        if (shape) add(root, 'root');
      }
    }
  }

  // Secant trend reversals allow one or more genuinely flat sampled intervals.
  let previousTrend = 0;
  let previousIndex = 0;
  for (let i = 1; i <= count && probe.remaining() > 64; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    if (![a.y, b.y].every(Number.isFinite) || !connected(a.x, b.x)) { previousTrend = 0; continue; }
    const trend = sign(b.y - a.y, valueNoise([a.y, b.y], spanY));
    if (!trend) continue;
    if (previousTrend && trend !== previousTrend && i - previousIndex <= 4) {
      const left = samples[Math.max(0, previousIndex - 1)];
      const right = b;
      if (connected(left.x, right.x)) {
        const direction = previousTrend < 0 ? 1 : -1;
        const seed = samples.slice(previousIndex - 1, i + 1).reduce((best, p) => direction * p.y < direction * best.y ? p : best, a);
        const candidate = refineExtremum(evaluate, left.x, right.x, seed, direction);
        if (candidate) {
          const h = Math.min(dx / 4, candidate.x - left.x, right.x - candidate.x);
          const shape = localShape(evaluate, candidate.x, h);
          const yl = evaluate(candidate.x - h);
          const yr = evaluate(candidate.x + h);
          const noise = valueNoise([candidate.y, yl, yr], spanY);
          const witness = Number.isFinite(yl) && Number.isFinite(yr)
            && direction * (yl - candidate.y) > noise && direction * (yr - candidate.y) > noise;
          if (shape && witness) {
            if (shape.kind === 'corner') add(candidate, 'corner');
            else if (Math.abs(shape.slope) < Math.max(1e-5, Math.abs((yr - candidate.y) / h) * 0.01)) add(candidate, direction === 1 ? 'min' : 'max');
            if (candidate.y === 0) add(candidate, 'root');
          }
        }
      }
    }
    previousTrend = trend;
    previousIndex = i;
  }

  const curvature = (x: number, h: number): number => {
    const a = evaluate(x - h); const b = evaluate(x); const c = evaluate(x + h);
    if (![a, b, c].every(Number.isFinite)) return NaN;
    return ((a - b) + (c - b)) / (h * h);
  };
  const curvatureNoise = (ys: number[], h: number) => valueNoise(ys, spanY) / (h * h) + spanY / (spanX * spanX) * 1e-8;
  let previousCurvature = 0;
  let curvatureIndex = 0;
  for (let i = 1; i < count && probe.remaining() > 96; i++) {
    const a = samples[i - 1]; const b = samples[i]; const c = samples[i + 1];
    if (![a.y, b.y, c.y].every(Number.isFinite) || !connected(a.x, c.x)) { previousCurvature = 0; continue; }
    const current = sign(((a.y - b.y) + (c.y - b.y)) / (dx * dx), curvatureNoise([a.y, b.y, c.y], dx));
    if (!current) continue;
    if (previousCurvature && current !== previousCurvature && i - curvatureIndex <= 4) {
      let left = samples[curvatureIndex].x;
      let right = b.x;
      const h = dx / 4;
      if (connected(left - h, right + h)) {
        let fl = curvature(left, h);
        let fr = curvature(right, h);
        let bestX = (left + right) / 2;
        if (Number.isFinite(fl) && Number.isFinite(fr) && Math.sign(fl) !== Math.sign(fr)) {
          for (let j = 0; j < 28; j++) {
            const x = (left + right) / 2;
            const fm = curvature(x, h);
            if (!Number.isFinite(fm)) break;
            bestX = x;
            if (Math.abs(fm) <= curvatureNoise([evaluate(x)], h)) break;
            if (Math.sign(fm) === Math.sign(fl)) { left = x; fl = fm; }
            else { right = x; fr = fm; }
          }
          const y = evaluate(bestX);
          const shape = localShape(evaluate, bestX, h);
          const smallH = h / 2;
          const before = curvature(bestX - h, smallH);
          const after = curvature(bestX + h, smallH);
          const beforeWide = curvature(bestX - 2 * h, smallH);
          const afterWide = curvature(bestX + 2 * h, smallH);
          const center = curvature(bestX, smallH);
          const noise = curvatureNoise([y, evaluate(bestX - 2 * h), evaluate(bestX + 2 * h)], smallH);
          if (shape?.kind === 'smooth' && [before, after, beforeWide, afterWide, center].every(Number.isFinite)
            && Math.abs(before) > noise * 4 && Math.abs(after) > noise * 4
            && Math.sign(before) !== Math.sign(after)
            && Math.sign(before) === Math.sign(beforeWide) && Math.sign(after) === Math.sign(afterWide)
            && Math.abs(center) < Math.min(Math.abs(before), Math.abs(after)) * 0.1 + noise) add({ x: bestX, y }, 'inflect');
        }
      }
    }
    previousCurvature = current;
    curvatureIndex = i;
  }

  markers.sort((a, b) => a.x - b.x);
  const counters: Partial<Record<Marker['kind'], number>> = {};
  const codes = { root: 'X', yint: 'Y', max: 'MAX', min: 'MIN', inflect: 'I', corner: 'C' };
  return markers.map((marker) => {
    const n = (counters[marker.kind] ?? 0) + 1;
    counters[marker.kind] = n;
    return { ...marker, label: `${prefix}${codes[marker.kind]}${marker.kind === 'yint' ? '' : n}` };
  });
}
