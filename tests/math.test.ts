import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compileFunction, detectReciprocalAsymptotes, expressionToLatex, normalizeExpression,
  type ConstantValues, type MathOptions,
} from '../src/lib/math';

const constants: ConstantValues = { k: '2', p: '3', q: '-4', m: '5', n: '6' };
const radians: MathOptions = { angleUnit: 'radians', logBase: '10' };
const degrees: MathOptions = { angleUnit: 'degrees', logBase: '10' };
const natural: MathOptions = { angleUnit: 'radians', logBase: 'e' };

function close(actual: number, expected: number, tolerance = 1e-10): void {
  assert.ok(Number.isFinite(actual), `Expected a finite value, got ${actual}`);
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`);
}
function valid(raw: string, values = constants, options = radians) {
  const compiled = compileFunction(raw, values, 'en', options);
  assert.equal(compiled.valid, true, `${raw}: ${compiled.message}`);
  return compiled;
}
function invalid(raw: string, values = constants): void {
  const compiled = compileFunction(raw, values, 'en');
  assert.equal(compiled.valid, false, `${raw} should not be accepted`);
  assert.ok(compiled.message);
  assert.ok(Number.isNaN(compiled.evaluator(2)));
}
function closeList(actual: number[] | undefined, expected: number[]): void {
  assert.equal(actual?.length ?? 0, expected.length);
  expected.forEach((value, index) => close(actual![index], value));
}

test('DSE k(x-p)^2+q and optional y/f(x) prefixes evaluate correctly', () => {
  for (const raw of ['k(x-p)^2+q', 'y=k(x-p)^2+q', 'f(x) = k(x-p)^2+q']) {
    const f = valid(raw);
    close(f.evaluator(3), -4);
    close(f.evaluator(5), 4);
    close(f.evaluator(-1), 28);
  }
});

test('implicit products split every supported constant and x, not just kx', () => {
  for (const raw of ['kp x', 'kpx', 'kp(x)', 'k*p*x']) close(valid(raw).evaluator(4), 24);
  close(valid('kpmnx').evaluator(2), 360);
  close(valid('qkpx').evaluator(2), -48);
  close(valid('2(x-p)(x+p)').evaluator(5), 32);
  close(valid('2pi x').evaluator(1), 2 * Math.PI);
  close(valid('2e3x').evaluator(2), 4_000);
  close(valid('xsin(x)').evaluator(Math.PI / 2), Math.PI / 2);
  close(valid('2√(x)+|x-3|').evaluator(4), 5);
  close(valid('K(X-P)^2+Q').evaluator(5), 4);
  assert.equal(normalizeExpression('kpx'), 'k*p*x');
});

test('unknown identifiers, functions, assignments, containers, and unsupported operations are rejected', () => {
  for (const raw of [
    'foo(x)', 'unknown+x', 'abc', 'kz*x', 'x2', 'sin', 'sinh(x)', 'gamma(x)',
    'x=2', 'k=7', 'f(x)=x=2', 'g(x)=x^2', 'x;2', '[x,2]', 'x[1]',
    'x<1', 'x==1', 'x?1:2', 'x!', 'x%2', 'x to cm', 'true', 'i*x',
    'import("x")', 'evaluate("x")', 'sin(x,2)', 'sqrt()', 'log(x,2,3)',
  ]) invalid(raw);
});

test('DSE defaults log to base 10, keeps explicit ln natural, and supports log(x,base)', () => {
  close(compileFunction('log(x)', constants, 'en').evaluator(100), 2);
  close(valid('ln(x)').evaluator(Math.E), 1);
  close(valid('log(x)', constants, natural).evaluator(Math.E), 1);
  close(valid('ln(x)', constants, natural).evaluator(100), Math.log(100));
  close(valid('log(x,2)').evaluator(8), 3);
  close(valid('log(x,0.5)').evaluator(8), -3);
  close(valid('log10(x)', constants, natural).evaluator(100), 2);
  assert.ok(Number.isNaN(valid('log(x)').evaluator(0)));
  assert.ok(Number.isNaN(valid('ln(x)').evaluator(-1)));
  invalid('log(x,1)');
  invalid('log(x,-2)');
});

test('trigonometric functions and inverse trigonometry respect angle units', () => {
  close(valid('sin(x)').evaluator(Math.PI / 2), 1);
  close(valid('sin(x)', constants, degrees).evaluator(90), 1);
  close(valid('cos(x)', constants, degrees).evaluator(180), -1);
  close(valid('tan(x)', constants, degrees).evaluator(45), 1);
  close(valid('sin(x)').evaluator(90), Math.sin(90));
  close(valid('asin(x)', constants, degrees).evaluator(1), 90);
  close(valid('acos(x)', constants, degrees).evaluator(-1), 180);
  close(valid('atan(x)', constants, degrees).evaluator(1), 45);
  close(valid('asin(x)').evaluator(1), Math.PI / 2);
  assert.ok(Number.isNaN(valid('tan(x)', constants, degrees).evaluator(90)));
  assert.ok(Number.isNaN(valid('acos(x)').evaluator(2)));
});

test('negative x supports real odd-denominator rational powers', () => {
  close(valid('x^(1/3)').evaluator(-8), -2);
  close(valid('x^(2/3)').evaluator(-8), 4);
  close(valid('x^(-1/3)').evaluator(-8), -0.5);
  close(valid('x^(-2/3)').evaluator(-8), 0.25);
  close(valid('(-8)^(1/3)').evaluator(0), -2);
  close(valid('(-8)^(2/3)').evaluator(0), 4);
  close(valid('sqrt(x^(2/3))').evaluator(-8), 2);
  close(valid('x^(1/5)').evaluator(-32), -2);
  assert.ok(Number.isNaN(valid('x^(1/2)').evaluator(-8)));
  assert.ok(Number.isNaN(valid('x^pi').evaluator(-8)));
});

test('real-domain evaluation returns NaN only outside valid finite inputs', () => {
  const sqrt = valid('sqrt(x)');
  close(sqrt.evaluator(9), 3);
  close(sqrt.evaluator(0), 0);
  assert.ok(Number.isNaN(sqrt.evaluator(-1)));
  assert.ok(Number.isNaN(sqrt.evaluator(Infinity)));
  assert.ok(Number.isNaN(valid('exp(x)').evaluator(1000)));
  assert.ok(Number.isNaN(valid('x^0.5').evaluator(-1)));
  invalid('sqrt(-1)');
  invalid('ln(-1)');
  invalid('1/0');
  invalid('1/(x-x)');
  invalid('1/(1/(x-x))');
  invalid('ln(x-x)');
  invalid('1/(sin(x)-sin(x))');
  invalid('1/(1/(x*x-x^2))+sin(x)');
  invalid('x+sqrt(-1)');
  invalid('sqrt(-x^2-1)');
  invalid('log(-abs(x)-1)');
});

test('domain-restricted and narrow/shifted functions are not rejected by finite sampling', () => {
  close(valid('sqrt(x-1000000)').evaluator(1000009), 3);
  close(valid('ln(x-1000000)').evaluator(1000001), 0);
  close(valid('sqrt(0.000001-(x-12345)^2)').evaluator(12345), 0.001);
  close(valid('asin(x-10000)').evaluator(10001), Math.PI / 2);
  const tinyDomain = valid('sqrt((x-1000)*(1000.000001-x))');
  assert.ok(Number.isFinite(tinyDomain.evaluator(1000.0000005)));
  assert.ok(Number.isNaN(tinyDomain.evaluator(1001)));
});

test('constants are safely evaluated with mode semantics and dependency/cycle checking', () => {
  const values: ConstantValues = { k: 'p+1', p: 'log(100)', q: 'ln(e)', m: 'sqrt(4)', n: 'sin(90)' };
  close(valid('k+p+q+m+n', values, degrees).evaluator(0), 9);
  invalid('x', { ...constants, k: 'unknown' });
  invalid('x', { ...constants, k: 'x' });
  invalid('x', { ...constants, k: 'p', p: 'k' });
  invalid('x', { ...constants, k: 'q=2' });
  invalid('x', { ...constants, k: 'sqrt(-1)' });
});

test('numericLatex substitutes negative and positive constants and shows log/angle meanings', () => {
  const f = valid('k(x-p)^2+q+log(x)+ln(x)');
  assert.match(f.numericLatex, /2/);
  assert.match(f.numericLatex, /3/);
  assert.match(f.numericLatex, /-4/);
  assert.match(f.numericLatex, /\\log_\{10\}/);
  assert.match(f.numericLatex, /\\ln/);
  assert.doesNotMatch(f.numericLatex, /\b[kpq]\b/);
  assert.match(expressionToLatex('log(x)'), /\\log_\{10\}/);
  assert.match(expressionToLatex('log(x)', natural), /\\ln/);
  assert.match(expressionToLatex('ln(x)'), /\\ln/);
  assert.match(expressionToLatex('log(x,2)', natural), /\\log_\{2\}/);
  assert.match(valid('sin(x-p)', constants, degrees).numericLatex, /\\circ/);
  assert.match(expressionToLatex('asin(x)', degrees), /\\frac\{180\}\{\\pi\}/);
});

test('shifted reciprocal has the correct vertical and horizontal asymptotes', () => {
  const metadata = detectReciprocalAsymptotes('k/(x-p)+q', constants);
  close(metadata.vertical!, 3);
  close(metadata.horizontal!, -4);
  closeList(metadata.verticals, [3]);
  closeList(metadata.horizontals, [-4]);
  const f = valid('k/(x-p)+q');
  close(f.evaluator(5), -3);
  assert.ok(Number.isNaN(f.evaluator(3)));
  closeList(detectReciprocalAsymptotes('2/(2x-6)+5', constants).verticals, [3]);
  closeList(detectReciprocalAsymptotes('(x-p)^(-2)', constants).verticals, [3]);
});

test('rational functions detect multiple real poles, repeated poles, and obliques', () => {
  const twoPoles = detectReciprocalAsymptotes('1/((x-1)(x+2))', constants);
  closeList(twoPoles.verticals, [-2, 1]);
  closeList(twoPoles.horizontals, [0]);
  closeList(detectReciprocalAsymptotes('1/(x^2-1)', constants).verticals, [-1, 1]);
  closeList(detectReciprocalAsymptotes('1/((x-1)^2)', constants).verticals, [1]);
  closeList(detectReciprocalAsymptotes('1/((x-1)(x-2)(x-3))', constants).verticals, [1, 2, 3]);
  closeList(detectReciprocalAsymptotes('1/(x^2+1)', constants).verticals, []);
  closeList(detectReciprocalAsymptotes('1/(x^2+1)', constants).horizontals, [0]);
  const oblique = detectReciprocalAsymptotes('(x^2+1)/(x-1)', constants);
  assert.equal(oblique.obliques?.length, 1);
  close(oblique.obliques![0].slope, 1);
  close(oblique.obliques![0].intercept, 1);
  assert.equal(oblique.horizontal, undefined);
  const slant = detectReciprocalAsymptotes('2x+3+1/x', constants);
  close(slant.obliques![0].slope, 2);
  close(slant.obliques![0].intercept, 3);
});

test('cancelled denominator factors are holes rather than vertical asymptotes', () => {
  const cancelled = detectReciprocalAsymptotes('(x^2-1)/(x-1)', constants);
  closeList(cancelled.verticals, []);
  assert.equal(cancelled.holes?.length, 1);
  close(cancelled.holes![0].x, 1);
  close(cancelled.holes![0].y, 2);
  assert.ok(Number.isNaN(valid('(x^2-1)/(x-1)').evaluator(1)));
  const mixed = detectReciprocalAsymptotes('(x-1)/((x-1)(x+2))', constants);
  closeList(mixed.verticals, [-2]);
  close(mixed.holes![0].x, 1);
  close(mixed.holes![0].y, 1 / 3);
  const twoHoles = detectReciprocalAsymptotes('(x^2-1)/(x^2-1)', constants);
  assert.equal(twoHoles.holes?.length, 2);
  close(twoHoles.holes![0].x, -1);
  close(twoHoles.holes![0].y, 1);
  close(twoHoles.holes![1].x, 1);
  close(twoHoles.holes![1].y, 1);
  closeList(twoHoles.verticals, []);
  const nested = detectReciprocalAsymptotes('1/(1/x)', constants);
  closeList(nested.verticals, []);
  close(nested.holes![0].x, 0);
  close(nested.holes![0].y, 0);
  const zero = detectReciprocalAsymptotes('0/(x-1)', constants);
  closeList(zero.verticals, []);
  close(zero.holes![0].x, 1);
  close(zero.holes![0].y, 0);
  closeList(detectReciprocalAsymptotes('(x-1)^2/((x-1)^3)', constants).verticals, [1]);
  const extraCancellation = detectReciprocalAsymptotes('(x-1)^3/((x-1)^2)', constants);
  closeList(extraCancellation.verticals, []);
  close(extraCancellation.holes![0].x, 1);
  close(extraCancellation.holes![0].y, 0);
});

test('tiny nonzero numerators do not become fake cancellation holes', () => {
  closeList(detectReciprocalAsymptotes('1e-20/(x-1)', constants).verticals, [1]);
  const almostCancelled = detectReciprocalAsymptotes('(x-1+1e-12)/(x-1)', constants);
  closeList(almostCancelled.verticals, [1]);
  assert.equal(almostCancelled.holes, undefined);
  closeList(detectReciprocalAsymptotes('(x-1+1e-15)/(x-1)', constants).verticals, [1]);
  closeList(detectReciprocalAsymptotes('1/(((x-1)^2+1e-15)*(x+2))', constants).verticals, [-2]);
  closeList(detectReciprocalAsymptotes('1/((x^2-2)^2)', constants).verticals, [-Math.SQRT2, Math.SQRT2]);
});

test('near-zero quadratic numerators remain true poles with finite values on both sides', () => {
  for (const [scale, residual, raw] of [
    [1_000_000, 1e-8, '(1000000*(x-1)^2+1e-8)/(x-1)'],
    [1, 1e-15, '((x-1)^2+1e-15)/(x-1)'],
  ] as const) {
    const metadata = detectReciprocalAsymptotes(raw, constants);
    closeList(metadata.verticals, [1]);
    assert.equal(metadata.holes, undefined, raw);
    const f = valid(raw);
    assert.ok(Number.isNaN(f.evaluator(1)));
    for (const epsilon of [-1e-10, 1e-10]) {
      const x = 1 + epsilon;
      const delta = x - 1;
      const value = f.evaluator(x);
      close(value, scale * delta + residual / delta);
      assert.equal(Math.sign(value), Math.sign(epsilon));
    }
  }
});

test('verified factor cancellation preserves genuine quadratic and irrational holes', () => {
  for (const raw of ['1000000*(x-1)^2/(x-1)', '(x-1)^2/(x-1)']) {
    const metadata = detectReciprocalAsymptotes(raw, constants);
    closeList(metadata.verticals, []);
    assert.equal(metadata.holes?.length, 1);
    close(metadata.holes![0].x, 1);
    close(metadata.holes![0].y, 0);
    const f = valid(raw);
    assert.ok(Number.isNaN(f.evaluator(1)));
    assert.ok(Number.isFinite(f.evaluator(1 - 1e-10)));
    assert.ok(Number.isFinite(f.evaluator(1 + 1e-10)));
  }
  const irrational = detectReciprocalAsymptotes('(x^2-2)/(x^2-2)', constants);
  closeList(irrational.verticals, []);
  assert.equal(irrational.holes?.length, 2);
  close(irrational.holes![0].x, -Math.SQRT2);
  close(irrational.holes![1].x, Math.SQRT2);
  irrational.holes!.forEach((hole) => close(hole.y, 1));
  closeList(detectReciprocalAsymptotes('(x^2-2)^2/((x^2-2)^3)', constants).verticals, [-Math.SQRT2, Math.SQRT2]);
  const repeated = detectReciprocalAsymptotes('(x^2-2)^3/((x^2-2)^2)', constants);
  closeList(repeated.verticals, []);
  assert.equal(repeated.holes?.length, 2);
  repeated.holes!.forEach((hole) => close(hole.y, 0));
});

test('unverified cancellation at approximate irrational roots is not certified', () => {
  const metadata = detectReciprocalAsymptotes('(x^2-2)/(x-sqrt(2))', constants);
  closeList(metadata.verticals, []);
  assert.equal(metadata.holes, undefined);
});

test('affine logarithms use the actual domain boundary, including reversed and scaled inputs', () => {
  for (const raw of ['log(x-p)+q', 'ln(x-p)', 'log(x-p,2)', 'k log(2x-6)+q', 'ln(-2(x-3))']) {
    const metadata = detectReciprocalAsymptotes(raw, constants);
    closeList(metadata.verticals, [3]);
    assert.equal(metadata.horizontal, undefined);
  }
  closeList(detectReciprocalAsymptotes('log(x+p)', constants, natural).verticals, [-3]);
  closeList(detectReciprocalAsymptotes('log(x-(p+q))', constants).verticals, [-1]);
  assert.deepEqual(detectReciprocalAsymptotes('0*log(x-p)', constants), {});
});

test('polynomials and non-rational/non-affine-log forms do not get guessed asymptotes', () => {
  for (const raw of ['x', 'x^2', 'k(x-p)^2+q', 'x/(2)', 'log(x^2+1)', 'ln(exp(x))', 'log(x)+x', 'sin(1/x)', 'sqrt(x)', 'foo(x)', '1/0']) {
    assert.deepEqual(detectReciprocalAsymptotes(raw, constants), {}, raw);
  }
  const polynomialGrowth = detectReciprocalAsymptotes('x^2+1/x', constants);
  closeList(polynomialGrowth.verticals, [0]);
  assert.equal(polynomialGrowth.horizontal, undefined);
  assert.equal(polynomialGrowth.obliques, undefined);
});
