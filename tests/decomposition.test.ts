import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyzeTarget, coordinateMapLatex, explainStep, guideNumber, localizeTargetMessage,
} from '../src/lib/decomposition';
import { composeSteps, evaluateAffine } from '../src/lib/transforms';
import type { ConstantValues } from '../src/lib/math';
import type { GraphAffine, TransformStep } from '../src/types';

const defaults: ConstantValues = { k: '1', p: '0', q: '0', m: '1', n: '0' };

function close(actual: number, expected: number): void {
  assert.ok(Number.isFinite(actual), `Expected a finite number, got ${actual}`);
  assert.ok(Math.abs(actual - expected) < 1e-10 * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`);
}

function assertAffine(actual: GraphAffine | undefined, expected: GraphAffine): void {
  if (!actual) throw new Error('Expected an affine coordinate map');
  for (const key of ['ax', 'bx', 'ay', 'by'] as const) close(actual[key], expected[key]);
}

// Deliberately independent of composeSteps: execute operations on a concrete point.
function movePoint(steps: TransformStep[], x: number, y: number): [number, number] {
  for (const step of steps) {
    switch (step.kind) {
      case 'translate': x += step.dx ?? 0; y += step.dy ?? 0; break;
      case 'scale-x': x *= step.factor ?? 1; break;
      case 'scale-y': y *= step.factor ?? 1; break;
      case 'reflect-x': y = -y; break;
      case 'reflect-y': x = -x; break;
      case 'reflect-vertical': x = 2 * (step.c ?? 0) - x; break;
      case 'reflect-horizontal': y = 2 * (step.c ?? 0) - y; break;
    }
  }
  return [x, y];
}

const cases: Array<{
  name: string; raw: string; A: number; B: number; C: number; D: number;
  constants?: ConstantValues; kinds: TransformStep['kind'][];
}> = [
  {
    name: 'negative outside coefficient', raw: '-2 f(3x-6)+1', A: -2, B: 3, C: -6, D: 1,
    kinds: ['scale-x', 'translate', 'scale-y', 'reflect-x', 'translate'],
  },
  {
    name: 'positive coefficients and left/down translation', raw: 'g(x)=3f(2x+4)-5', A: 3, B: 2, C: 4, D: -5,
    kinds: ['scale-x', 'translate', 'scale-y', 'translate'],
  },
  {
    name: 'negative inside and outside coefficients', raw: '-2f(-3x-6)+1', A: -2, B: -3, C: -6, D: 1,
    kinds: ['scale-x', 'reflect-y', 'translate', 'scale-y', 'reflect-x', 'translate'],
  },
  {
    name: 'exact rational arithmetic', raw: 'y=-(3/2)f((2/3)x-5/6)+7/4', A: -3 / 2, B: 2 / 3, C: -5 / 6, D: 7 / 4,
    kinds: ['scale-x', 'translate', 'scale-y', 'reflect-x', 'translate'],
  },
  {
    name: 'all five named constants and mx-style products', raw: 'k f(px+q)+m+n', A: -2, B: -3, C: 6, D: 1 / 4 + 2 / 3,
    constants: { k: '-2', p: '-3', q: '6', m: '1/4', n: '2/3' },
    kinds: ['scale-x', 'reflect-y', 'translate', 'scale-y', 'reflect-x', 'translate'],
  },
  {
    name: 'outer parentheses and constant denominator', raw: '2*(f(4*x-8)+3)/5-1', A: 2 / 5, B: 4, C: -8, D: 2 * 3 / 5 - 1,
    kinds: ['scale-x', 'translate', 'scale-y', 'translate'],
  },
  {
    name: 'constants may reference other constants safely', raw: 'k f(mx-p)+q', A: 3 / 2, B: 1, C: -3, D: 1 / 3,
    constants: { k: 'p/2', p: '3', q: '1/3', m: '1', n: '0' },
    kinds: ['translate', 'scale-y', 'translate'],
  },
  {
    name: 'identity scales are omitted', raw: '-f(-x)', A: -1, B: -1, C: 0, D: 0,
    kinds: ['reflect-y', 'reflect-x'],
  },
  {
    name: 'unicode operators and rational inner arithmetic', raw: 'g(x) = −2 × f((x−1) ÷ 3) + 1', A: -2, B: 1 / 3, C: -1 / 3, D: 1,
    kinds: ['scale-x', 'translate', 'scale-y', 'reflect-x', 'translate'],
  },
];

for (const entry of cases) {
  test(`analyse and independently map: ${entry.name}`, () => {
    const result = analyzeTarget(entry.raw, entry.constants ?? defaults);
    assert.equal(result.valid, true, result.message);
    const generatedSteps = result.steps;
    if (!generatedSteps) throw new Error('Expected generated steps');
    assert.deepEqual(generatedSteps.map((step) => step.kind), entry.kinds);
    // These expectations come directly from A f(Bx+C)+D, not from the analyser.
    const expected = { ax: 1 / entry.B, bx: -entry.C / entry.B, ay: entry.A, by: entry.D };
    assertAffine(result.affine, expected);
    assertAffine(composeSteps(generatedSteps), expected);
    for (const [x, y] of [[-2, -3], [0, 0], [4, 5.5]]) {
      const [nextX, nextY] = movePoint(generatedSteps, x, y);
      close(nextX, (x - entry.C) / entry.B);
      close(nextY, entry.A * y + entry.D);
    }
    const f = (x: number) => x * x + 2 * x - 3;
    for (const x of [-1, 0, 2]) {
      close(evaluateAffine(f, result.affine!, x), entry.A * f(entry.B * x + entry.C) + entry.D);
    }
    assert.equal(new Set(generatedSteps.map((step) => step.id)).size, generatedSteps.length);
    for (const step of generatedSteps) {
      if (step.kind === 'scale-x' || step.kind === 'scale-y') assert.ok((step.factor ?? 0) > 0);
    }
  });
}

test('identity is a valid, empty decomposition, not an unsupported result', () => {
  const result = analyzeTarget('f(x)', defaults);
  assert.equal(result.valid, true);
  assert.deepEqual(result.steps, []);
  assert.deepEqual(result.affine, { ax: 1, bx: 0, ay: 1, by: 0 });
});

test('fraction identities and exact decimal cancellations omit no-op transformations', () => {
  for (const raw of ['(1/3+2/3)f((1/7*7)x)+1/5-0.2', 'f(x+0.1+0.2-0.3)']) {
    const result = analyzeTarget(raw, defaults);
    assert.equal(result.valid, true, result.message);
    assert.deepEqual(result.steps, []);
    assert.deepEqual(result.affine, { ax: 1, bx: 0, ay: 1, by: 0 });
  }
});

test('sqrt, abs and pi/e constants are safely evaluated without arbitrary functions', () => {
  const result = analyzeTarget('sqrt(2)f(abs(-2)x-pi)+e', defaults);
  assert.equal(result.valid, true, result.message);
  assertAffine(result.affine, { ax: 1 / 2, bx: Math.PI / 2, ay: Math.sqrt(2), by: Math.E });
});

test('unused invalid constants do not block an otherwise valid numeric target', () => {
  const result = analyzeTarget('2f(x)', { ...defaults, n: 'not a valid value' });
  assert.equal(result.valid, true);
});

test('fresh ids are unique across successful decompositions', () => {
  const first = analyzeTarget('-2 f(3x-6)+1', defaults).steps!;
  const second = analyzeTarget('-2 f(3x-6)+1', defaults).steps!;
  const ids = [...first, ...second].map((step) => step.id);
  assert.equal(new Set(ids).size, ids.length);
});

const rejected = [
  '', 'g(x)=', 'f(x^2)', 'f(x*x)', 'f(1/x)', 'f(x/(x+1))', 'f(abs(x))', 'f(sqrt(x))',
  'f(x)^2', '1/f(x)', 'sqrt(f(x))', 'f(x)+x', 'x*f(x)',
  'f(x)+f(x)', 'f(x)-f(x)', 'f(f(x))', 'f(x,1)', 'f()', 'x+1',
  'f(0*x+1)', '0*f(x)+1', 'f((0.1+0.2-0.3)x+1)', '(0.1+0.2-0.3)f(x)',
  'f(x)/0', 'f(x)+sin(1)', 'f(x)+unknown', 'f(x); import("bad")',
  'g(x)=f(x)=1', 'f(x)+[1,2]', 'f(x)+a.b', 'f(x)+1!',
];

for (const raw of rejected) {
  test(`rejects with an explicit diagnostic: ${raw || '(empty)'}`, () => {
    const result = analyzeTarget(raw, defaults);
    assert.equal(result.valid, false, `Unexpectedly accepted ${raw}`);
    assert.equal(result.affine, undefined);
    assert.equal(result.steps, undefined);
    assert.ok(result.message && result.message.trim().length > 0);
    assert.ok(localizeTargetMessage(result.message, 'zh').length > 0);
    assert.equal(localizeTargetMessage(result.message, 'en'), result.message);
  });
}

test('A=0 and B=0 explain the unsupported degeneracy explicitly', () => {
  assert.match(analyzeTarget('0f(x)+2', defaults).message!, /A=0/);
  assert.match(analyzeTarget('f(2)', defaults).message!, /B=0/);
});

test('used invalid, unsafe, or circular constants return explicit errors', () => {
  for (const constants of [
    { ...defaults, k: 'x+1' },
    { ...defaults, k: 'p', p: 'k' },
    { ...defaults, k: '1/0' },
    { ...defaults, k: 'import("bad")' },
    { ...defaults, k: 'sqrt(-1)' },
  ]) {
    const result = analyzeTarget('k f(x)', constants);
    assert.equal(result.valid, false);
    assert.match(result.message!, /constant/i);
  }
});

test('excessive input and numerically unrepresentable factors are rejected rather than blank', () => {
  for (const raw of ['f(x)+' + '1+'.repeat(1500) + '1', 'f(1e400*x)', '(1e-300*1e-300)*f(x)']) {
    const result = analyzeTarget(raw, defaults);
    assert.equal(result.valid, false);
    assert.ok(result.message);
  }
});

test('tiny but nonzero coefficients remain supported and are not printed as zero', () => {
  const result = analyzeTarget('1e-12*f(1e12*x)', defaults);
  assert.equal(result.valid, true, result.message);
  assert.equal(result.affine?.ax, 1e-12);
  assert.equal(result.affine?.ay, 1e-12);
  assert.equal(guideNumber(1e-12), '1e-12');
  assert.deepEqual(result.steps?.map((step) => step.kind), ['scale-x', 'scale-y']);
});

test('changing execution order changes the translation/scaling answer', () => {
  const scaleThenMove: TransformStep[] = [
    { id: 'a', kind: 'scale-x', factor: 1 / 3 }, { id: 'b', kind: 'translate', dx: 2 },
  ];
  const moveThenScale = [...scaleThenMove].reverse();
  const forward = movePoint(scaleThenMove, 6, 1);
  const reverse = movePoint(moveThenScale, 6, 1);
  close(forward[0], 6 / 3 + 2);
  close(reverse[0], (6 + 2) / 3);
  assert.notEqual(forward[0], reverse[0]);
  assert.notDeepEqual(composeSteps(scaleThenMove), composeSteps(moveThenScale));
});

test('step recurrences refer to the previous function and maps include mirror offsets', () => {
  const vertical = explainStep({ id: 'v', kind: 'reflect-vertical', c: 3 }, 2, 'en');
  const horizontal = explainStep({ id: 'h', kind: 'reflect-horizontal', c: -2 }, 3, 'zh');
  assert.match(vertical.recurrence, /g_\{1\}/);
  assert.match(vertical.recurrence, /g_\{2\}\(x\)=/);
  assert.match(vertical.coordinateMap, /-x\+6/);
  assert.match(horizontal.coordinateMap, /-y-4/);
  assert.match(horizontal.description, /y=-2/);
  assert.match(vertical.warning, /inside/);
});

test('every step has bilingual directed prose without raw LaTeX', () => {
  const steps: TransformStep[] = [
    { id: 't', kind: 'translate', dx: -1 / 3, dy: 2 / 5 },
    { id: 'sx', kind: 'scale-x', factor: 1 / 3 }, { id: 'sy', kind: 'scale-y', factor: 3 / 2 },
    { id: 'rx', kind: 'reflect-x' }, { id: 'ry', kind: 'reflect-y' },
    { id: 'rv', kind: 'reflect-vertical', c: 1 / 2 }, { id: 'rh', kind: 'reflect-horizontal', c: -1 / 3 },
  ];
  for (const language of ['zh', 'en'] as const) {
    for (const [index, step] of steps.entries()) {
      const item = explainStep(step, index + 1, language);
      for (const text of [item.title, item.description, item.warning]) {
        assert.ok(text.length > 0);
        assert.equal(text.includes('\\'), false, text);
      }
      assert.ok(item.recurrence.length > 0);
      assert.ok(item.coordinateMap.length > 0);
    }
  }
  assert.match(explainStep(steps[0], 1, 'en').description, /1\/3 units left/);
  assert.match(explainStep(steps[0], 1, 'zh').description, /向左/);
  assert.equal(guideNumber(1 / 3), '1/3');
  assert.equal(guideNumber(-0), '0');
  assert.equal(coordinateMapLatex({ ax: 1, bx: 0, ay: 1, by: 0 }), '(x,y)\\longmapsto\\left(x,\\;y\\right)');
});

test('literal spelling survives IEEE-754 precision limits before rational arithmetic', () => {
  for (const raw of [
    'f(x)+(9007199254740993-9007199254740992)',
    'f(x)+(0.10000000000000001-0.1)*1e17',
  ]) {
    const result = analyzeTarget(raw, defaults);
    assert.equal(result.valid, true, result.message);
    assertAffine(result.affine, { ax: 1, bx: 0, ay: 1, by: 1 });
    assert.deepEqual(result.steps?.map((step) => step.kind), ['translate']);
  }
});
