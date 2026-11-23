import assert from 'node:assert/strict';
import test from 'node:test';
import { affineFormula, animationFrameAt, composeSteps, evaluateAffine, interpolateAffine, numberToLatex, transformAsymptotes } from '../src/lib/transforms';
import { graphGeometry, constrainRange } from '../src/lib/graphGeometry';
import type { TransformStep } from '../src/types';

const step = (kind: TransformStep['kind'], data = {}): TransformStep => ({ id: kind, kind, ...data });
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`);

// Independent point oracle deliberately does not use affine composition.
function directPoint(x: number, y: number, steps: TransformStep[]) {
  for (const s of steps) {
    switch (s.kind) {
      case 'translate': x += s.dx ?? 0; y += s.dy ?? 0; break;
      case 'scale-x': x *= s.factor ?? 1; break;
      case 'scale-y': y *= s.factor ?? 1; break;
      case 'reflect-x': y = -y; break;
      case 'reflect-y': x = -x; break;
      case 'reflect-vertical': x = 2 * (s.c ?? 0) - x; break;
      case 'reflect-horizontal': y = 2 * (s.c ?? 0) - y; break;
    }
  }
  return { x, y };
}

const cases = [
  step('translate', { dx: 2, dy: -3 }), step('scale-x', { factor: .5 }), step('scale-y', { factor: 3 }),
  step('reflect-x'), step('reflect-y'), step('reflect-vertical', { c: -2 }), step('reflect-horizontal', { c: 4 }),
];

test('All seven operations and their ordered pairs agree with independent point mapping', () => {
  const functions = [(x: number) => x * x - 4, (x: number) => x * x * x, (x: number) => Math.abs(x - .3), (x: number) => 1 / (x - 1.7) + 3, Math.sin, (x: number) => Math.sqrt(x + 5)];
  const sequences = [[], ...cases.map((s) => [s]), ...cases.flatMap((a) => cases.map((b) => [a, b])), cases, [...cases].reverse()];
  for (const f of functions) for (const steps of sequences) for (const x of [-4.2, -1, 0, .3, 1, 2, 4.7]) {
    const y = f(x);
    if (!Number.isFinite(y)) continue;
    const expected = directPoint(x, y, steps);
    const matrix = composeSteps(steps);
    close(matrix.ax * x + matrix.bx, expected.x);
    close(matrix.ay * y + matrix.by, expected.y);
    close(evaluateAffine(f, matrix, expected.x), expected.y);
  }
});

test('Stretch after translation scales the translated offset; swapping order is different', () => {
  const a = composeSteps([step('translate', { dx: 2, dy: 1 }), step('scale-x', { factor: 3 }), step('scale-y', { factor: 2 })]);
  assert.deepEqual(a, { ax: 3, bx: 6, ay: 2, by: 2 });
  const b = composeSteps([step('scale-x', { factor: 3 }), step('scale-y', { factor: 2 }), step('translate', { dx: 2, dy: 1 })]);
  assert.deepEqual(b, { ax: 3, bx: 2, ay: 2, by: 1 });
});

test('Shifted reciprocal transforms poles and limits consistently', () => {
  const a = composeSteps([step('translate', { dx: 2, dy: 1 })]);
  const result = transformAsymptotes({ vertical: 2, horizontal: 3, verticals: [2, -1], horizontals: [3], holes: [{ x: 0, y: 2 }], obliques: [{ slope: 2, intercept: 3 }] }, a);
  assert.equal(result.vertical, 4); assert.equal(result.horizontal, 4);
  assert.deepEqual(result.verticals, [4, 1]);
  assert.deepEqual(result.holes, [{ x: 2, y: 3 }]);
  assert.deepEqual(result.obliques, [{ slope: 2, intercept: 0 }]);
});

test('Tiny nonzero horizontal factors are not mistaken for zero', () => {
  const a = composeSteps([step('scale-x', { factor: 1e-12 })]);
  close(evaluateAffine((x) => x * x, a, 2e-12), 4);
  assert.notEqual(numberToLatex(1e-12), '0');
  assert.equal(numberToLatex(.5), '\\frac{1}{2}');
  assert.match(numberToLatex(1.234e-12), /10/);
  assert.doesNotMatch(affineFormula('f', a), /undefined/);
});

test('Reflection animation is finite point motion, including collapsed midpoint, with exact endpoints', () => {
  const steps = [step('translate', { dx: 2, dy: 1 }), step('reflect-vertical', { c: 3 }), step('reflect-x')];
  for (const position of [0, 1, 1.25, 1.5, 1.75, 2, 2.5, 3]) {
    const frame = animationFrameAt(steps, position);
    const a = interpolateAffine(frame.from, frame.to, frame.progress);
    const x = a.ax * 4 + a.bx; const y = a.ay * 16 + a.by;
    assert.ok(Number.isFinite(x) && Number.isFinite(y));
    if (Number.isInteger(position)) assert.deepEqual(a, composeSteps(steps.slice(0, position)));
  }
  const midpoint = animationFrameAt(steps, 1.5);
  const a = interpolateAffine(midpoint.from, midpoint.to, midpoint.progress);
  close(a.ax, 0); close(a.bx, 3);
});

test('Both axes have equal physical units before and after zoom/pan', () => {
  for (const range of [{ xmin: -8, xmax: 8, ymin: -6, ymax: 6 }, { xmin: 3, xmax: 7, ymin: -10, ymax: 10 }, { xmin: -.01, xmax: .02, ymin: -.02, ymax: .03 }]) {
    const g = graphGeometry(range);
    close(g.toX(1) - g.toX(0), g.toY(0) - g.toY(1));
    close(g.fromX(g.toX(.8)), .8); close(g.fromY(g.toY(-.7)), -.7);
    assert.ok(g.width <= 812 + 1e-7 && g.height <= 516 + 1e-7);
  }
  const limited = constrainRange({ xmin: 0, xmax: 0, ymin: 1, ymax: 1 });
  assert.ok(limited.xmax > limited.xmin && limited.ymax > limited.ymin);
});
