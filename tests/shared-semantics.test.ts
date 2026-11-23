import assert from 'node:assert/strict';
import test from 'node:test';
import { compileFunction, resolveConstantValues, type ConstantValues, type MathOptions } from '../src/lib/math';
import { analyzeTarget } from '../src/lib/decomposition';
import { composeSteps, evaluateAffine } from '../src/lib/transforms';

const defaults: ConstantValues = { k: '1', p: '0', q: '0', m: '1', n: '0' };
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) <= 1e-11 * Math.max(1, Math.abs(b)), `${a} != ${b}`);

test('Shared decimal cancellation is evaluated once with graph semantics, not an independent exact constant engine', () => {
  const constants = { ...defaults, k: '1+(0.10000000000000001-0.1)*1e17' };
  const original = compileFunction('x', constants);
  const explicit = compileFunction('kx', constants);
  const target = analyzeTarget('k f(x)', constants);
  assert.ok(original.valid && explicit.valid && target.valid);
  assert.equal(resolveConstantValues(constants).k, 1);
  assert.equal(target.affine?.ay, 1);
  close(evaluateAffine(original.evaluator, composeSteps(target.steps!), 2), explicit.evaluator(2));
});

for (const [name, definition, options] of [
  ['degree constant', 'sin(90)', { angleUnit: 'degrees', logBase: '10' }],
  ['common-log constant', 'log(100)', { angleUnit: 'radians', logBase: '10' }],
  ['natural-log constant', 'log(100)', { angleUnit: 'radians', logBase: 'e' }],
] as Array<[string, string, MathOptions]>) {
  test(`Target and original agree on active ${name}`, () => {
    const constants = { ...defaults, k: definition };
    const original = compileFunction('x', constants, 'en', options);
    const explicit = compileFunction('k*x', constants, 'en', options);
    const target = analyzeTarget('k f(x)', constants, options);
    assert.ok(target.valid && original.valid && explicit.valid, target.message);
    close(target.affine!.ay, resolveConstantValues(constants, options).k);
    close(evaluateAffine(original.evaluator, composeSteps(target.steps!), 3), explicit.evaluator(3));
  });
}

test('Target qx juxtaposition agrees with q*x and the original function parser', () => {
  const constants = { ...defaults, q: '2' };
  const target = analyzeTarget('q f(qx)+1', constants);
  const explicitTarget = analyzeTarget('q f(q*x)+1', constants);
  assert.ok(target.valid);
  assert.deepEqual(target.affine, explicitTarget.affine);
  assert.deepEqual(target.affine, { ax: .5, bx: 0, ay: 2, by: 1 });
  const original = compileFunction('x^2', constants);
  const explicit = compileFunction('q*(qx)^2+1', constants);
  close(evaluateAffine(original.evaluator, composeSteps(target.steps!), 3), explicit.evaluator(3));
});
