import test from 'node:test';
import assert from 'node:assert/strict';
import { analyseCurve, sampleCurve, tangentAt } from '../src/lib/plotting';
import type { Point } from '../src/lib/plotting';

const range = { xmin: -3, xmax: 3, ymin: -10, ymax: 10 };
const finite = (segments: Point[][]) => {
  assert.ok(segments.length > 0);
  for (const segment of segments) for (const p of segment) {
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
  }
};
const doesNotCross = (segments: Point[][], x: number) => {
  for (const segment of segments) {
    for (let i = 1; i < segment.length; i++) {
      assert.ok(!(segment[i - 1].x < x && segment[i].x > x), `crossed ${x}`);
    }
  }
};
const close = (actual: number, expected: number, tolerance = 1e-5) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);

test('steep continuous lines and polynomials remain connected, independent of y jumps', () => {
  const line = sampleCurve((x) => 1e8 * x + 7, range);
  finite(line);
  assert.equal(line.length, 1);
  close(line[0][0].x, range.xmin);
  close(line[0].at(-1)!.x, range.xmax);
  const cubic = sampleCurve((x) => 1e6 * x ** 3 + 1e5 * x, range);
  finite(cubic);
  assert.equal(cubic.length, 1);
  close(cubic[0][0].x, range.xmin);
  close(cubic[0].at(-1)!.x, range.xmax);
  assert.equal(sampleCurve((x) => 1e8 * (x - 0.137) ** 2, range).length, 1);
});

test('quarter probes reveal a curve whose midpoint matches the endpoint chord', () => {
  const segments = sampleCurve((x) => Math.sin(2 * Math.PI * x), { xmin: 0, xmax: 1, ymin: -2, ymax: 2 }, { pixelWidth: 64, maxPoints: 1500 });
  finite(segments);
  assert.equal(segments.length, 1);
  assert.ok(segments[0].some((p) => p.y > 0.98));
  assert.ok(segments[0].some((p) => p.y < -0.98));
});

test('off-grid reciprocal poles are not joined, including vertical translations', () => {
  for (const pole of [0.137123, -0.394827, 1.00173]) {
    for (const offset of [0, 400]) {
      const segments = sampleCurve((x) => 1 / (x - pole) + offset, range);
      finite(segments);
      doesNotCross(segments, pole);
      assert.ok(segments.some((s) => s.at(-1)!.x < pole));
      assert.ok(segments.some((s) => s[0].x > pole));
    }
  }
});

test('tan poles are not joined even when the evaluator returns a finite huge value', () => {
  const segments = sampleCurve(Math.tan, { xmin: -4, xmax: 4, ymin: -5, ymax: 5 });
  finite(segments);
  doesNotCross(segments, -Math.PI / 2);
  doesNotCross(segments, Math.PI / 2);
});

test('explicit known breaks create gaps and are never evaluated', () => {
  const pole = 0.17319;
  const segments = sampleCurve((x) => {
    assert.notEqual(x, pole);
    return 1 / (x - pole);
  }, range, { breaks: [pole] });
  finite(segments);
  doesNotCross(segments, pole);
  assert.ok(segments.every((s) => s.every((p) => p.x !== pole)));
});

test('floor and ceil consist only of horizontal runs, not diagonals across their jumps', () => {
  for (const evaluator of [Math.floor, Math.ceil, (x: number) => Math.floor(x - 0.137)]) {
    const segments = sampleCurve(evaluator, range);
    finite(segments);
    for (const segment of segments) for (let i = 1; i < segment.length; i++) {
      assert.ok(segment[i].y === segment[i - 1].y);
    }
  }
});

test('sqrt respects its domain boundary and abs stays continuous', () => {
  const boundary = 0.173;
  const segments = sampleCurve((x) => Math.sqrt(x - boundary), range);
  finite(segments);
  assert.ok(segments.flat().every((p) => p.x >= boundary && p.y >= 0));
  assert.equal(segments.length, 1);
  close(segments[0][0].x, boundary, 2e-5);
  const abs = sampleCurve((x) => Math.abs(x - boundary), range);
  assert.equal(abs.length, 1);
});

test('sampling and analysis evaluator cost and output are hard bounded', () => {
  for (const budget of [0, 1, 4, 32, 256, 1024]) {
    let calls = 0;
    const evaluator = (x: number) => { calls++; return Math.sin(1000 * x) + 1 / (x - 0.1721); };
    const segments = sampleCurve(evaluator, range, { maxPoints: budget });
    assert.ok(calls <= budget, `${calls} exceeds ${budget}`);
    assert.ok(segments.flat().length <= budget);
    calls = 0;
    const markers = analyseCurve(evaluator, range, 'f', { maxPoints: budget });
    assert.ok(calls <= budget, `${calls} exceeds ${budget}`);
    assert.ok(markers.length <= 32);
  }
});

test('exceptions, nonfinite values and invalid ranges do not leak invalid points', () => {
  const segments = sampleCurve((x) => { if (x < 0) throw new Error('domain'); return x; }, range);
  finite(segments);
  assert.ok(segments.flat().every((p) => p.x >= 0));
  assert.deepEqual(sampleCurve(() => Infinity, range), []);
  assert.deepEqual(sampleCurve((x) => x, { ...range, xmin: 4 }), []);
  assert.deepEqual(analyseCurve((x) => x, { ...range, ymin: NaN }, 'f'), []);
});

test('zero/constant/linear curves have no floods of noisy numerical features', () => {
  for (const evaluator of [() => 0, () => 2, (x: number) => 1.23456789 * x + 0.321234]) {
    const markers = analyseCurve(evaluator, range, 'f');
    assert.equal(markers.filter((m) => ['max', 'min', 'inflect', 'corner'].includes(m.kind)).length, 0);
    assert.ok(markers.filter((m) => m.kind === 'root').length <= 1);
  }
  assert.equal(analyseCurve(() => 0, range, 'f').filter((m) => m.kind === 'root').length, 0);
});

test('neither poles nor small positive minima become roots', () => {
  for (const evaluator of [(x: number) => 1 / (x - 0.137123), Math.tan]) {
    const markers = analyseCurve(evaluator, range, 'f');
    assert.ok(!markers.some((m) => Math.abs(m.x - 0.137123) < 1e-3 && m.kind === 'root'));
    assert.ok(!markers.some((m) => Math.abs(Math.abs(m.x) - Math.PI / 2) < 1e-3));
  }
  for (const offset of [1e-3, 1e-9, 1e-12]) {
    const markers = analyseCurve((x) => (x - 0.123) ** 2 + offset, range, 'f');
    assert.equal(markers.filter((m) => m.kind === 'root').length, 0);
  }
});

test('residual verification also rejects a finite sign-changing step', () => {
  const markers = analyseCurve((x) => x < 0.137123 ? -0.001 : 0.001, range, 'f');
  assert.equal(markers.filter((m) => m.kind === 'root').length, 0);
  assert.equal(markers.filter((m) => m.kind === 'inflect').length, 0);
});

test('quadratic extrema are refined, not merely nearest samples', () => {
  const markers = analyseCurve((x) => 2 * (x - 0.137123) ** 2 - 3, range, 'g');
  const minima = markers.filter((m) => m.kind === 'min');
  assert.equal(minima.length, 1);
  close(minima[0].x, 0.137123);
  close(minima[0].y, -3);
  assert.equal(markers.filter((m) => m.kind === 'inflect').length, 0);
  assert.equal(markers.filter((m) => m.kind === 'root').length, 2);
  assert.match(minima[0].label, /^gMIN/);
  const maxima = analyseCurve((x) => -((x + 0.173) ** 2) + 2, range, 'f').filter((m) => m.kind === 'max');
  assert.equal(maxima.length, 1);
  close(maxima[0].x, -0.173);
});

test('cubic inflections are refined and can coexist with intercept markers', () => {
  for (const shift of [0, 0.137123]) {
    const markers = analyseCurve((x) => (x - shift) ** 3 + 0.4, range, 'f');
    const inflections = markers.filter((m) => m.kind === 'inflect');
    assert.equal(inflections.length, 1);
    close(inflections[0].x, shift);
    close(inflections[0].y, 0.4);
    assert.equal(markers.filter((m) => m.kind === 'corner').length, 0);
  }
  assert.equal(analyseCurve((x) => x ** 3, range, 'f').filter((m) => m.kind === 'inflect').length, 1);
});

test('abs has a corner, never an inflection, and no tangent at its vertex', () => {
  for (const shift of [0, 0.137123]) {
    const evaluator = (x: number) => Math.abs(x - shift);
    const markers = analyseCurve(evaluator, range, 'f');
    const corners = markers.filter((m) => m.kind === 'corner');
    assert.equal(corners.length, 1);
    close(corners[0].x, shift);
    assert.equal(markers.filter((m) => m.kind === 'inflect').length, 0);
    assert.equal(tangentAt(evaluator, shift), undefined);
  }
});

test('numerical tangents accept steep smooth lines and reject jumps/poles/domains', () => {
  const tangent = tangentAt((x) => 1e8 * x + 3, 0.2);
  assert.ok(tangent);
  close(tangent!.slope, 1e8, 0.02);
  close(tangent!.intercept, 3, 0.01);
  const quadratic = tangentAt((x) => x * x, 0);
  assert.ok(quadratic);
  close(quadratic!.slope, 0);
  const cubic = tangentAt((x) => x ** 3, 1);
  assert.ok(cubic);
  close(cubic!.slope, 3);
  assert.equal(tangentAt(Math.floor, 0), undefined);
  assert.equal(tangentAt((x) => 1 / (x - 0.137123), 0.137123), undefined);
  assert.equal(tangentAt(Math.tan, Math.PI / 2), undefined);
  assert.equal(tangentAt(Math.sqrt, 0), undefined);
});

test('known singularities do not receive markers, and offscreen y-intercepts are omitted', () => {
  const pole = 0.137123;
  const markers = analyseCurve((x) => 1 / (x - pole), range, 'f', { breaks: [pole] });
  assert.ok(markers.every((m) => Math.abs(m.x - pole) > 1e-5));
  assert.equal(markers.filter((m) => m.kind !== 'yint').length, 0);
  assert.equal(analyseCurve((x) => x + 100, range, 'f').filter((m) => m.kind === 'yint').length, 0);
  assert.equal(analyseCurve((x) => x, { ...range, xmin: 1 }, 'f').filter((m) => m.kind === 'yint').length, 0);
});
