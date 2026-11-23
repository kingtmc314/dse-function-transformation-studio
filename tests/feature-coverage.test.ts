import assert from 'node:assert/strict';
import test from 'node:test';
import { analyseCurve } from '../src/lib/plotting';
import { numberToLatex } from '../src/lib/transforms';

test('Detected features are not truncated at an arbitrary marker count', () => {
  const markers = analyseCurve((x) => Math.sin(20 * x), { xmin: -Math.PI, xmax: Math.PI, ymin: -2, ymax: 2 }, 'f', { maxPoints: 16384 });
  assert.ok(markers.filter((marker) => marker.kind === 'root').length >= 35);
  assert.ok(markers.length > 32);
  assert.equal(new Set(markers.map((marker) => marker.label)).size, markers.length);
});

test('Scientific notation remains valid LaTeX for enormous and tiny values', () => {
  assert.match(numberToLatex(1e21), /\\times 10\^\{21\}/);
  assert.match(numberToLatex(1e-21), /\\times 10\^\{-21\}/);
  assert.equal(numberToLatex(2.00000000001), '2');
});

test('Tiny nonzero jump residuals are not accepted as zero crossings', () => {
  const markers = analyseCurve((x) => x < .12345 ? -1e-12 : 1e-12, { xmin: -1, xmax: 1, ymin: -1, ymax: 1 }, 'f');
  assert.equal(markers.filter((marker) => marker.kind === 'root').length, 0);
});
