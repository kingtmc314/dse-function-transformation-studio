import { all, create } from 'mathjs';
import type { ConstantNode, FunctionNode, MathNode, OperatorNode, ParenthesisNode, SymbolNode } from 'mathjs';
import type { Asymptotes } from '../types';

const math = create(all, { number: 'number', predictable: true });
const constantNames = ['k', 'p', 'q', 'm', 'n'] as const;
const standardFunctions = new Set(['abs', 'acos', 'asin', 'atan', 'ceil', 'cos', 'exp', 'floor', 'ln', 'log', 'log10', 'max', 'min', 'round', 'sin', 'sqrt', 'tan']);
const symbolNames = new Set<string>([...constantNames, 'x', 'pi', 'e']);

export interface MathOptions {
  angleUnit: 'radians' | 'degrees';
  logBase: '10' | 'e';
}

export const DEFAULT_MATH_OPTIONS: Readonly<MathOptions> = Object.freeze({ angleUnit: 'radians', logBase: '10' });

export interface CompiledFunction {
  valid: boolean;
  evaluator: (x: number) => number;
  normalized: string;
  latex: string;
  /** Constants substituted, with the active log base and angle convention shown. */
  numericLatex: string;
  message?: string;
}

/** Conservative metadata for rational functions and affine logarithms, not a general CAS. */
export interface ExtendedAsymptotes extends Asymptotes {
  verticals?: number[];
  horizontals?: number[];
  obliques?: { slope: number; intercept: number }[];
  holes?: { x: number; y: number }[];
}

export type ConstantValues = Record<'k' | 'p' | 'q' | 'm' | 'n', string>;
export type MathLanguage = 'zh' | 'en';

function resolveOptions(options?: MathOptions): MathOptions {
  return { ...DEFAULT_MATH_OPTIONS, ...options };
}

type Token = { text: string; kind: 'number' | 'symbol' | 'function' | 'other' };

function productSymbols(name: string): Token[] | undefined {
  if (!/^(?:pi|[kpmnqxe])+$/.test(name)) return undefined;
  return (name.match(/pi|[kpmnqxe]/g) ?? []).map((text) => ({ text, kind: 'symbol' }));
}

function insertImplicitMultiplication(source: string): string {
  const lexemes = source.match(/(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z_][A-Za-z_0-9]*|[^\s]/g) ?? [];
  const tokens: Token[] = [];
  lexemes.forEach((text, index) => {
    if (/^[A-Za-z_]/.test(text)) {
      const name = text.toLowerCase();
      const followedByBracket = lexemes[index + 1] === '(';
      if (standardFunctions.has(name)) {
        tokens.push({ text: name, kind: followedByBracket ? 'function' : 'symbol' });
        return;
      }
      const symbols = productSymbols(name);
      if (symbols) {
        tokens.push(...symbols);
        return;
      }
      // Also accept xsin(x), klog(x), etc., but never split arbitrary unknown words.
      if (followedByBracket) {
        for (const fn of standardFunctions) {
          if (!name.endsWith(fn)) continue;
          const prefix = productSymbols(name.slice(0, -fn.length));
          if (prefix) {
            tokens.push(...prefix, { text: fn, kind: 'function' });
            return;
          }
        }
      }
      tokens.push({ text, kind: followedByBracket ? 'function' : 'symbol' });
    } else {
      tokens.push({ text, kind: /^(?:\d|\.\d)/.test(text) ? 'number' : 'other' });
    }
  });
  return tokens.map((token, index) => {
    const previous = tokens[index - 1];
    const end = previous && (previous.kind === 'number' || previous.kind === 'symbol' || previous.text === ')');
    const start = token.kind !== 'other' || token.text === '(';
    return `${end && start ? '*' : ''}${token.text}`;
  }).join('');
}

export function normalizeExpression(raw: string): string {
  return insertImplicitMultiplication(raw.trim()
    .replace(/^\s*(?:y|f\s*\(\s*x\s*\))\s*=\s*/i, '')
    .replace(/[×⋅·]/g, '*')
    .replace(/[÷]/g, '/')
    .replace(/[−–]/g, '-')
    .replace(/π/g, 'pi')
    .replace(/√\s*\(/g, 'sqrt(')
    .replace(/\|([^|]+)\|/g, 'abs($1)'));
}

function parseExpression(raw: string): MathNode {
  if (raw.length > 2_000) throw new Error('unsupported');
  const node = math.parse(normalizeExpression(raw));
  let count = 0;
  node.traverse(() => { if (++count > 512) throw new Error('unsupported'); });
  return node;
}

type Interval = { min: number; max: number };
type ScalarExpression = { evaluate: (x: number) => number; variable: boolean; range: Interval };
const allReal: Interval = { min: -Infinity, max: Infinity };
const interval = (min: number, max: number): Interval => Number.isNaN(min) || Number.isNaN(max) ? allReal : { min, max };

function multiplyRange(a: Interval, b: Interval): Interval {
  const values = [a.min, a.max].flatMap((x) => [b.min, b.max].map((y) => x === 0 || y === 0 ? 0 : x * y));
  return interval(Math.min(...values), Math.max(...values));
}

function reciprocalRange(a: Interval): Interval {
  if (a.min === 0 && a.max === 0) throw new Error('domain');
  if (a.min <= 0 && a.max >= 0) return allReal;
  return interval(1 / a.max, 1 / a.min);
}

function realPower(base: number, exponent: number): number {
  // Predictable mathjs preserves real odd-denominator powers, e.g. (-8)^(1/3) = -2.
  const value = math.pow(base, exponent);
  return typeof value === 'number' ? value : NaN;
}

function powerRange(a: Interval, exponent?: number): Interval {
  if (exponent === undefined) return allReal;
  if (exponent === 0) return { min: 1, max: 1 };
  if (exponent < 0) return reciprocalRange(powerRange(a, -exponent));
  if (Number.isInteger(exponent)) {
    if (exponent % 2 === 1) return interval(a.min ** exponent, a.max ** exponent);
    const smallest = a.min <= 0 && a.max >= 0 ? 0 : Math.min(Math.abs(a.min), Math.abs(a.max));
    return interval(smallest ** exponent, Math.max(Math.abs(a.min), Math.abs(a.max)) ** exponent);
  }
  const negativeSign = realPower(-1, exponent);
  if (negativeSign === -1) return interval(realPower(a.min, exponent), realPower(a.max, exponent));
  if (negativeSign === 1) {
    const smallest = a.min <= 0 && a.max >= 0 ? 0 : Math.min(Math.abs(a.min), Math.abs(a.max));
    return interval(smallest ** exponent, Math.max(Math.abs(a.min), Math.abs(a.max)) ** exponent);
  }
  if (a.max < 0) throw new Error('domain');
  return interval(Math.max(0, a.min) ** exponent, a.max ** exponent);
}

function callFunction(name: string, values: number[], options: MathOptions): number {
  const [value, extra] = values;
  const angle = options.angleUnit === 'degrees' ? value * Math.PI / 180 : value;
  const inverseScale = options.angleUnit === 'degrees' ? 180 / Math.PI : 1;
  switch (name) {
    case 'abs': return Math.abs(value);
    case 'sin': return Math.sin(angle);
    case 'cos': return Math.cos(angle);
    case 'tan': return Math.abs(Math.cos(angle)) <= 8 * Number.EPSILON ? NaN : Math.tan(angle);
    case 'asin': return Math.asin(value) * inverseScale;
    case 'acos': return Math.acos(value) * inverseScale;
    case 'atan': return Math.atan(value) * inverseScale;
    case 'sqrt': return Math.sqrt(value);
    case 'exp': return Math.exp(value);
    case 'ln': return value > 0 ? Math.log(value) : NaN;
    case 'log10': return value > 0 ? Math.log10(value) : NaN;
    case 'log': {
      const base = extra ?? (options.logBase === '10' ? 10 : Math.E);
      return value > 0 && base > 0 && base !== 1 ? Math.log(value) / Math.log(base) : NaN;
    }
    case 'floor': return Math.floor(value);
    case 'ceil': return Math.ceil(value);
    case 'round': {
      if (extra === undefined) return Math.round(value);
      if (!Number.isInteger(extra) || Math.abs(extra) > 100) return NaN;
      const scale = 10 ** extra;
      return Math.round(value * scale) / scale;
    }
    case 'min': return Math.min(...values);
    case 'max': return Math.max(...values);
    default: return NaN;
  }
}

function functionRange(name: string, args: ScalarExpression[], options: MathOptions): Interval {
  const a = args[0].range;
  switch (name) {
    case 'abs': return interval(a.min <= 0 && a.max >= 0 ? 0 : Math.min(Math.abs(a.min), Math.abs(a.max)), Math.max(Math.abs(a.min), Math.abs(a.max)));
    case 'sqrt':
      if (a.max < 0) throw new Error('domain');
      return interval(Math.sqrt(Math.max(0, a.min)), Math.sqrt(a.max));
    case 'ln': case 'log': case 'log10': {
      if (a.max <= 0) throw new Error('domain');
      const base = name === 'ln' ? Math.E : name === 'log10' ? 10
        : args[1] ? (args[1].variable ? undefined : args[1].evaluate(0)) : options.logBase === '10' ? 10 : Math.E;
      if (base === undefined) return allReal;
      if (base <= 0 || base === 1) throw new Error('domain');
      const min = a.min <= 0 ? -Infinity : Math.log(a.min) / Math.log(base);
      const max = Math.log(a.max) / Math.log(base);
      return base > 1 ? interval(min, max) : interval(max, a.min <= 0 ? Infinity : min);
    }
    case 'sin': case 'cos': return { min: -1, max: 1 };
    case 'asin': case 'acos':
      if (a.max < -1 || a.min > 1) throw new Error('domain');
      return name === 'asin' ? interval(options.angleUnit === 'degrees' ? -90 : -Math.PI / 2, options.angleUnit === 'degrees' ? 90 : Math.PI / 2)
        : interval(0, options.angleUnit === 'degrees' ? 180 : Math.PI);
    case 'atan': return interval(options.angleUnit === 'degrees' ? -90 : -Math.PI / 2, options.angleUnit === 'degrees' ? 90 : Math.PI / 2);
    case 'exp': return interval(Math.exp(a.min), Math.exp(a.max));
    case 'min': return interval(Math.min(...args.map((v) => v.range.min)), Math.min(...args.map((v) => v.range.max)));
    case 'max': return interval(Math.max(...args.map((v) => v.range.min)), Math.max(...args.map((v) => v.range.max)));
    case 'ceil': return interval(Math.ceil(a.min), Math.ceil(a.max));
    case 'floor': return interval(Math.floor(a.min), Math.floor(a.max));
    default: return allReal;
  }
}

/** Builds scalar-only closures. No assignments, indexing, units, or arbitrary mathjs calls execute. */
function buildScalar(
  node: MathNode,
  resolveSymbol: (name: string) => number,
  options: MathOptions,
  allowX = true,
  depth = 0,
): ScalarExpression {
  if (depth > 100) throw new Error('unsupported');
  const child = (value: MathNode) => buildScalar(value, resolveSymbol, options, allowX, depth + 1);
  if (node.type === 'ParenthesisNode') return child((node as ParenthesisNode).content);
  if (node.type === 'ConstantNode') {
    const value = (node as ConstantNode).value;
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('domain');
    return { evaluate: () => value, variable: false, range: { min: value, max: value } };
  }
  if (node.type === 'SymbolNode') {
    const name = (node as SymbolNode).name;
    if (!symbolNames.has(name) || (name === 'x' && !allowX)) throw new Error('unsupported');
    if (name === 'x') return { evaluate: (x) => x, variable: true, range: allReal };
    const value = resolveSymbol(name);
    if (!Number.isFinite(value)) throw new Error('domain');
    return { evaluate: () => value, variable: false, range: { min: value, max: value } };
  }
  let args: ScalarExpression[];
  let operation: (values: number[]) => number;
  let range: Interval;
  if (node.type === 'OperatorNode') {
    const operator = node as OperatorNode;
    const fn: string = operator.fn;
    const arity = fn === 'unaryMinus' || fn === 'unaryPlus' ? 1 : 2;
    if (!['add', 'subtract', 'multiply', 'divide', 'pow', 'unaryMinus', 'unaryPlus'].includes(fn) || operator.args.length !== arity) throw new Error('unsupported');
    args = operator.args.map(child);
    const a = args[0].range;
    const b = args[1]?.range;
    switch (fn) {
      case 'unaryPlus': operation = ([v]) => v; range = a; break;
      case 'unaryMinus': operation = ([v]) => -v; range = interval(-a.max, -a.min); break;
      case 'add': operation = ([v, w]) => v + w; range = interval(a.min + b.min, a.max + b.max); break;
      case 'subtract':
        operation = ([v, w]) => v - w;
        range = operator.args[0].equals(operator.args[1]) ? { min: 0, max: 0 } : interval(a.min - b.max, a.max - b.min);
        break;
      case 'multiply': operation = ([v, w]) => v * w; range = multiplyRange(a, b); break;
      case 'divide': {
        const scope: Record<string, number> = {};
        operator.args[1].traverse((value) => {
          if (value.type !== 'SymbolNode') return;
          const name = (value as SymbolNode).name;
          if (name !== 'x' && symbolNames.has(name)) scope[name] = resolveSymbol(name);
        });
        const divisor = asRational(operator.args[1], scope, options);
        if (divisor && (isZero(divisor.numerator) || isZero(divisor.denominator) || divisor.exclusions.some(isZero))) throw new Error('domain');
        operation = ([v, w]) => w === 0 ? NaN : v / w;
        range = multiplyRange(a, reciprocalRange(b));
        break;
      }
      default: operation = ([v, w]) => realPower(v, w); range = powerRange(a, args[1].variable ? undefined : args[1].evaluate(0));
    }
  } else if (node.type === 'FunctionNode') {
    const fn = node as FunctionNode;
    if (fn.fn.type !== 'SymbolNode' || !standardFunctions.has(fn.fn.name)) throw new Error('unsupported');
    const name = fn.fn.name;
    const arity = fn.args.length;
    if (arity < 1 || arity > 64 || (!['min', 'max'].includes(name) && arity !== 1 && !(['log', 'round'].includes(name) && arity === 2))) throw new Error('unsupported');
    args = fn.args.map(child);
    operation = (values) => callFunction(name, values, options);
    range = functionRange(name, args, options);
  } else {
    throw new Error('unsupported');
  }
  const variable = args.some((arg) => arg.variable);
  const evaluate = (x: number): number => {
    const values = args.map((arg) => arg.evaluate(x));
    if (values.some((value) => !Number.isFinite(value))) return NaN;
    const result = operation(values);
    return Number.isFinite(result) ? result : NaN;
  };
  if (!variable) {
    const value = evaluate(0);
    if (!Number.isFinite(value)) throw new Error('domain');
    return { evaluate: () => value, variable, range: { min: value, max: value } };
  }
  return { evaluate, variable, range };
}

function readConstants(constants: ConstantValues, options: MathOptions, names: ReadonlyArray<keyof ConstantValues> = constantNames): Record<string, number> {
  const numeric: Record<string, number> = { pi: Math.PI, e: Math.E };
  const resolving = new Set<string>();
  const resolve = (name: string): number => {
    if (Object.hasOwn(numeric, name)) return numeric[name];
    if (!constantNames.includes(name as keyof ConstantValues) || resolving.has(name)) throw new Error('constant');
    resolving.add(name);
    const raw = constants[name as keyof ConstantValues]?.trim() || '0';
    const expression = buildScalar(parseExpression(raw), resolve, options, false);
    const value = expression.evaluate(0);
    if (!Number.isFinite(value)) throw new Error('constant');
    numeric[name] = value;
    resolving.delete(name);
    return value;
  };
  names.forEach(resolve);
  return numeric;
}

/** The same finite scalar semantics and active modes used by the graph evaluator. */
export function resolveConstantValues(constants: ConstantValues, options?: MathOptions, names?: ReadonlyArray<keyof ConstantValues>): Record<string, number> {
  return readConstants(constants, resolveOptions(options), names);
}

function latexForNode(node: MathNode, options: MathOptions): string {
  const texOptions = {
    parenthesis: 'keep', implicit: 'show',
    handler: (value: MathNode, renderOptions: object): string | undefined => {
      if (value.type !== 'FunctionNode') return undefined;
      const fn = value as FunctionNode;
      if (fn.fn.type !== 'SymbolNode') return undefined;
      const name = fn.fn.name;
      const argument = fn.args[0]?.toTex(renderOptions) ?? '';
      if (name === 'ln' || (name === 'log' && fn.args.length === 1 && options.logBase === 'e')) return `\\ln\\left(${argument}\\right)`;
      if (name === 'log' || name === 'log10') {
        const base = fn.args[1]?.toTex(renderOptions) ?? '10';
        return `\\log_{${base}}\\left(${argument}\\right)`;
      }
      if (options.angleUnit === 'degrees' && ['sin', 'cos', 'tan'].includes(name)) return `\\${name}\\left(\\left(${argument}\\right)^{\\circ}\\right)`;
      if (options.angleUnit === 'degrees' && ['asin', 'acos', 'atan'].includes(name)) return `\\left(\\frac{180}{\\pi}\\arc${name.slice(1)}\\left(${argument}\\right)\\right)`;
      return undefined;
    },
  };
  return node.toTex(texOptions);
}

export function expressionToLatex(raw: string, options?: MathOptions): string {
  const normalized = normalizeExpression(raw);
  if (!normalized) return '\\text{—}';
  try {
    return latexForNode(parseExpression(raw), resolveOptions(options));
  } catch {
    return '\\text{Invalid expression}';
  }
}

function localMessage(language: MathLanguage, chinese: string, english: string): string {
  return language === 'zh' ? chinese : english;
}

export function compileFunction(
  raw: string,
  constants: ConstantValues,
  language: MathLanguage = 'zh',
  options?: MathOptions,
): CompiledFunction {
  const normalized = normalizeExpression(raw);
  const modes = resolveOptions(options);
  const latex = expressionToLatex(raw, modes);
  const invalid = (message: string): CompiledFunction => ({ valid: false, normalized, latex, numericLatex: latex, evaluator: () => NaN, message });
  if (!normalized) return invalid(localMessage(language, '請先輸入函數。', 'Enter a function first.'));
  try {
    const scope = readConstants(constants, modes);
    const node = parseExpression(raw);
    const expression = buildScalar(node, (name) => scope[name], modes);
    // Exact polynomial zero denominators are invalid; never decide domain validity from a fixed x-sample window.
    const rational = asRational(node, scope, modes);
    if (rational && (isZero(rational.denominator) || rational.exclusions.some(isZero))) throw new Error('domain');
    const substituted = node.transform((value: MathNode): MathNode => {
      if (value.type !== 'SymbolNode' || (value as SymbolNode).name === 'x') return value;
      const numeric = scope[(value as SymbolNode).name];
      if (numeric === undefined) return value;
      return numeric < 0 ? new math.ParenthesisNode(new math.ConstantNode(numeric)) : new math.ConstantNode(numeric);
    });
    return {
      valid: true, normalized, latex,
      numericLatex: latexForNode(substituted, modes),
      evaluator: (x) => Number.isFinite(x) ? expression.evaluate(x) : NaN,
    };
  } catch (error) {
    if (error instanceof Error && error.message === 'domain') return invalid(localMessage(language, '這個函數或常數沒有可計算的實數值。請檢查定義域。', 'The function or a constant has no computable real value. Check its domain.'));
    return invalid(localMessage(language, '無法讀取這個函數或常數。只可使用 x、k、p、q、m、n、π、e 及支援的標準函數；請檢查括號。', 'Use x, k, p, q, m, n, pi, e and supported standard functions only. Check constants and parentheses.'));
  }
}

// Bounded polynomial arithmetic preserves original denominator exclusions even after cancellation.
// Unsupported/non-polynomial forms intentionally return no metadata rather than guessing from samples.
type Polynomial = number[]; // ascending powers
interface RationalExpression {
  numerator: Polynomial;
  denominator: Polynomial;
  exclusions: Polynomial[];
  numeratorFactors?: Polynomial[];
  denominatorFactors?: Polynomial[];
}
const MAX_POLYNOMIAL_DEGREE = 12;
const trim = (p: Polynomial): Polynomial => {
  const copy = [...p];
  while (copy.length > 1 && copy[copy.length - 1] === 0) copy.pop();
  return copy;
};
const isZero = (p: Polynomial): boolean => p.every((coefficient) => coefficient === 0);
const finitePolynomial = (p: Polynomial): boolean => p.length <= MAX_POLYNOMIAL_DEGREE + 1 && p.every(Number.isFinite);

function addPolynomial(a: Polynomial, b: Polynomial, sign = 1): Polynomial {
  return trim(Array.from({ length: Math.max(a.length, b.length) }, (_, i) => (a[i] ?? 0) + sign * (b[i] ?? 0)));
}
function multiplyPolynomial(a: Polynomial, b: Polynomial): Polynomial {
  const result = Array<number>(a.length + b.length - 1).fill(0);
  a.forEach((value, i) => b.forEach((other, j) => { result[i + j] += value * other; }));
  return trim(result);
}
function polynomialPower(p: Polynomial, exponent: number): Polynomial {
  let result = [1];
  for (let i = 0; i < exponent; i++) result = multiplyPolynomial(result, p);
  return result;
}

function asRational(node: MathNode, scope: Record<string, number>, options: MathOptions): RationalExpression | undefined {
  if (node.type === 'ParenthesisNode') return asRational((node as ParenthesisNode).content, scope, options);
  if (node.type === 'SymbolNode') {
    const name = (node as SymbolNode).name;
    const value = name === 'x' ? [0, 1] : [scope[name]];
    return finitePolynomial(value) ? { numerator: value, denominator: [1], exclusions: [] } : undefined;
  }
  if (node.type === 'ConstantNode') {
    const value = (node as ConstantNode).value;
    return typeof value === 'number' && Number.isFinite(value) ? { numerator: [value], denominator: [1], exclusions: [] } : undefined;
  }
  if (node.type === 'FunctionNode') {
    if (node.filter((n) => n.type === 'SymbolNode' && (n as SymbolNode).name === 'x').length) return undefined;
    try {
      const value = buildScalar(node, (name) => scope[name], options).evaluate(0);
      return Number.isFinite(value) ? { numerator: [value], denominator: [1], exclusions: [] } : undefined;
    } catch { return undefined; }
  }
  if (node.type !== 'OperatorNode') return undefined;
  const operator = node as OperatorNode;
  const a = asRational(operator.args[0], scope, options);
  if (!a) return undefined;
  const fn: string = operator.fn;
  if (fn === 'unaryPlus') return a;
  if (fn === 'unaryMinus') return { ...a, numerator: a.numerator.map((v) => -v) };
  const b = asRational(operator.args[1], scope, options);
  if (!b) return undefined;
  let numerator: Polynomial;
  let denominator: Polynomial;
  let numeratorFactors: Polynomial[];
  let denominatorFactors: Polynomial[];
  const aTop = a.numeratorFactors ?? [a.numerator];
  const aBottom = a.denominatorFactors ?? [a.denominator];
  const bTop = b.numeratorFactors ?? [b.numerator];
  const bBottom = b.denominatorFactors ?? [b.denominator];
  const exclusions = [...a.exclusions, ...b.exclusions];
  switch (fn) {
    case 'add': case 'subtract':
      numerator = addPolynomial(multiplyPolynomial(a.numerator, b.denominator), multiplyPolynomial(b.numerator, a.denominator), fn === 'add' ? 1 : -1);
      denominator = multiplyPolynomial(a.denominator, b.denominator);
      numeratorFactors = [numerator];
      denominatorFactors = [...aBottom, ...bBottom];
      break;
    case 'multiply':
      numerator = multiplyPolynomial(a.numerator, b.numerator);
      denominator = multiplyPolynomial(a.denominator, b.denominator);
      numeratorFactors = [...aTop, ...bTop];
      denominatorFactors = [...aBottom, ...bBottom];
      break;
    case 'divide':
      numerator = multiplyPolynomial(a.numerator, b.denominator);
      denominator = multiplyPolynomial(a.denominator, b.numerator);
      numeratorFactors = [...aTop, ...bBottom];
      denominatorFactors = [...aBottom, ...bTop];
      exclusions.push(...bTop);
      break;
    case 'pow': {
      if (b.numerator.length !== 1 || b.denominator.length !== 1) return undefined;
      const power = b.numerator[0] / b.denominator[0];
      if (!Number.isInteger(power) || Math.abs(power) > MAX_POLYNOMIAL_DEGREE) return undefined;
      if (power < 0) exclusions.push(...aTop);
      numerator = polynomialPower(power < 0 ? a.denominator : a.numerator, Math.abs(power));
      denominator = polynomialPower(power < 0 ? a.numerator : a.denominator, Math.abs(power));
      numeratorFactors = power === 0 ? [[1]] : power < 0 ? aBottom : aTop;
      denominatorFactors = power === 0 ? [[1]] : power < 0 ? aTop : aBottom;
      break;
    }
    default: return undefined;
  }
  return finitePolynomial(numerator) && finitePolynomial(denominator)
    ? { numerator, denominator, exclusions, numeratorFactors, denominatorFactors } : undefined;
}

function polynomialValue(p: Polynomial, x: number): number {
  return p.reduceRight((value, coefficient) => value * x + coefficient, 0);
}

// Exact dyadic arithmetic is used only to verify cancellation, not to estimate
// roots. Every finite JS coefficient has this exact binary representation.
type ExactCoefficient = { value: bigint; exponent: number };
const coefficientBits = new DataView(new ArrayBuffer(8));
function exactCoefficient(value: number): ExactCoefficient {
  if (value === 0) return { value: 0n, exponent: 0 };
  coefficientBits.setFloat64(0, value);
  const bits = coefficientBits.getBigUint64(0);
  const exponent = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & ((1n << 52n) - 1n);
  const significand = exponent === 0 ? fraction : fraction | (1n << 52n);
  return { value: bits >> 63n ? -significand : significand, exponent: exponent === 0 ? -1074 : exponent - 1075 };
}
function addExact(a: ExactCoefficient, b: ExactCoefficient): ExactCoefficient {
  const exponent = Math.min(a.exponent, b.exponent);
  return { value: (a.value << BigInt(a.exponent - exponent)) + (b.value << BigInt(b.exponent - exponent)), exponent };
}
function multiplyExact(a: ExactCoefficient, b: ExactCoefficient): ExactCoefficient {
  return { value: a.value * b.value, exponent: a.exponent + b.exponent };
}
function exactlyRoot(p: Polynomial, x: number): boolean {
  const point = exactCoefficient(x);
  return p.reduceRight((value, coefficient) => addExact(multiplyExact(value, point), exactCoefficient(coefficient)), exactCoefficient(0)).value === 0n;
}

/** Accept a proposed factor only when its product reconstructs every coefficient exactly. */
function verifiedQuotient(dividend: Polynomial, divisor: Polynomial): Polynomial | undefined {
  if (divisor.length < 2 || dividend.length < divisor.length) return undefined;
  const remainder = [...dividend];
  const quotient = Array<number>(dividend.length - divisor.length + 1).fill(0);
  for (let i = quotient.length - 1; i >= 0; i--) {
    quotient[i] = remainder[i + divisor.length - 1] / divisor[divisor.length - 1];
    if (!Number.isFinite(quotient[i])) return undefined;
    for (let j = 0; j < divisor.length; j++) remainder[i + j] -= quotient[i] * divisor[j];
  }
  // A zero floating-point remainder alone is not proof: rounded multiplication
  // could erase the small, nonzero residual that makes a true pole.
  for (let i = 0; i < dividend.length; i++) {
    let coefficient = exactCoefficient(0);
    for (let j = 0; j < divisor.length; j++) {
      if (i - j >= 0 && i - j < quotient.length) {
        coefficient = addExact(coefficient, multiplyExact(exactCoefficient(divisor[j]), exactCoefficient(quotient[i - j])));
      }
    }
    if (addExact(coefficient, exactCoefficient(-dividend[i])).value !== 0n) return undefined;
  }
  return trim(quotient);
}

function approximatelyRoot(p: Polynomial, x: number): boolean {
  // Linear factors have an explicit root: a tiny nonzero affine numerator is
  // still a pole, not a removable discontinuity, even when its residual is tiny.
  if (p.length === 2) return x === -p[0] / p[1];
  const value = polynomialValue(p, x);
  if (value === 0) return true;
  const scale = p.reduceRight((sum, coefficient) => sum * Math.abs(x) + Math.abs(coefficient), 0);
  return Number.isFinite(value) && Number.isFinite(scale) && Math.abs(value) <= 16 * Number.EPSILON * scale;
}
function uniqueSorted(values: number[]): number[] {
  return values.filter(Number.isFinite).sort((a, b) => a - b).filter((v, i, allValues) => i === 0 || Math.abs(v - allValues[i - 1]) > 128 * Number.EPSILON * Math.max(1, Math.abs(v), Math.abs(allValues[i - 1])));
}

/** Derivative isolation finds checked real roots of bounded low-degree polynomials. */
function realRoots(input: Polynomial): number[] {
  const p = trim(input);
  const degree = p.length - 1;
  if (degree < 1 || degree > MAX_POLYNOMIAL_DEGREE) return [];
  if (degree === 1) return Number.isFinite(-p[0] / p[1]) ? [-p[0] / p[1]] : [];
  if (degree === 2) {
    const [c, b, a] = p;
    // Scaling avoids unnecessary overflow in the discriminant.
    const scale = Math.max(Math.abs(a), Math.abs(b), Math.abs(c));
    const aa = a / scale; const bb = b / scale; const cc = c / scale;
    const discriminant = bb * bb - 4 * aa * cc;
    if (discriminant < 0 || !Number.isFinite(discriminant)) return [];
    if (discriminant === 0) return [-bb / (2 * aa)].filter(Number.isFinite);
    const q = -0.5 * (bb + (bb >= 0 ? 1 : -1) * Math.sqrt(discriminant));
    return uniqueSorted([q / aa, cc / q]).filter((root) => approximatelyRoot(p, root));
  }
  const bound = 1 + Math.max(...p.slice(0, -1).map((value) => Math.abs(value / p[degree])));
  if (!Number.isFinite(bound)) return [];
  const derivative = p.slice(1).map((value, i) => value * (i + 1));
  const critical = realRoots(derivative).filter((value) => value > -bound && value < bound);
  // A merely tiny positive minimum is not a root. Factored powers retain their
  // original factors above; uncertain repeated roots in expanded forms are omitted.
  const roots = critical.filter((value) => polynomialValue(p, value) === 0);
  const endpoints = [-bound, ...critical, bound];
  for (let i = 0; i < endpoints.length - 1; i++) {
    let low = endpoints[i]; let high = endpoints[i + 1];
    let left = polynomialValue(p, low); const right = polynomialValue(p, high);
    if (!Number.isFinite(left) || !Number.isFinite(right) || left === 0 || right === 0 || Math.sign(left) === Math.sign(right)) continue;
    for (let attempt = 0; attempt < 160; attempt++) {
      const middle = low + (high - low) / 2;
      if (middle === low || middle === high) break;
      const value = polynomialValue(p, middle);
      if (!Number.isFinite(value)) break;
      if (value === 0) { low = middle; high = middle; break; }
      if (Math.sign(left) === Math.sign(value)) { low = middle; left = value; } else high = middle;
    }
    const candidate = low + (high - low) / 2;
    if (approximatelyRoot(p, candidate)) roots.push(candidate);
  }
  return uniqueSorted(roots);
}

function cancelVerifiedFactors(numerator: Polynomial, denominator: Polynomial, factors: Polynomial[]): { numerator: Polynomial; denominator: Polynomial } {
  for (const factor of factors) {
    if (factor.length < 2) continue;
    while (numerator.length >= factor.length && denominator.length >= factor.length) {
      const top = verifiedQuotient(numerator, factor);
      const bottom = verifiedQuotient(denominator, factor);
      if (!top || !bottom) break;
      numerator = top;
      denominator = bottom;
    }
  }
  return { numerator, denominator };
}

function rationalMetadata(rational: RationalExpression): ExtendedAsymptotes {
  const { numerator, denominator, exclusions } = rational;
  if (isZero(denominator) || exclusions.some(isZero)) return {};
  const verticals: number[] = [];
  const holes: { x: number; y: number }[] = [];
  // Retained factors verify whole-factor cancellation even when individual
  // irrational roots cannot be represented exactly as floating-point numbers.
  const reduced = cancelVerifiedFactors(numerator, denominator, [
    ...(rational.numeratorFactors ?? [numerator]), ...(rational.denominatorFactors ?? [denominator]),
  ]);
  const roots = uniqueSorted([...exclusions, ...(rational.denominatorFactors ?? [denominator])].flatMap(realRoots));
  for (const x of roots) {
    if (isZero(numerator)) { holes.push({ x, y: 0 }); continue; }
    // Exact linear division also preserves expanded cancellations such as
    // (x^2-1)/(x-1), without treating a near-zero numerator as a factor.
    const local = cancelVerifiedFactors(reduced.numerator, reduced.denominator, [[-x, 1]]);
    if (approximatelyRoot(local.denominator, x)) {
      // An integer location is exact, whereas a non-integer location may be
      // only an approximation to an irrational shared root (e.g. sqrt(2)).
      const exactPole = Number.isSafeInteger(x) && exactlyRoot(local.denominator, x) && !exactlyRoot(local.numerator, x);
      if (exactPole || !approximatelyRoot(local.numerator, x)) verticals.push(x);
      // Near-zero values at an approximate root do not prove cancellation or
      // non-cancellation. Omit uncertain metadata rather than assert a hole
      // (or a false pole at an unverified genuine irrational cancellation).
      continue;
    }
    const y = polynomialValue(local.numerator, x) / polynomialValue(local.denominator, x);
    if (Number.isFinite(y)) holes.push({ x, y });
  }
  const result: ExtendedAsymptotes = {};
  if (verticals.length) { result.verticals = verticals; result.vertical = verticals[0]; }
  if (holes.length) result.holes = holes;
  // A standalone polynomial is not labelled an asymptote of itself.
  if (denominator.length > 1) {
    const difference = numerator.length - denominator.length;
    if (isZero(numerator) || difference < 0) result.horizontals = [0];
    else if (difference === 0) result.horizontals = [numerator[numerator.length - 1] / denominator[denominator.length - 1]];
    else if (difference === 1) {
      const slope = numerator[numerator.length - 1] / denominator[denominator.length - 1];
      const intercept = (numerator[numerator.length - 2] - slope * (denominator[denominator.length - 2] ?? 0)) / denominator[denominator.length - 1];
      if (Number.isFinite(slope) && Number.isFinite(intercept)) result.obliques = [{ slope, intercept }];
    }
    if (result.horizontals?.every(Number.isFinite)) result.horizontal = result.horizontals[0];
    else delete result.horizontals;
  }
  return result;
}

interface AffineLog { scale: number; offset: number; argumentSlope: number; argumentIntercept: number }
function scalarConstant(node: MathNode, scope: Record<string, number>, options: MathOptions): number | undefined {
  if (node.filter((value) => value.type === 'SymbolNode' && (value as SymbolNode).name === 'x').length) return undefined;
  try {
    const value = buildScalar(node, (name) => scope[name], options).evaluate(0);
    return Number.isFinite(value) ? value : undefined;
  } catch { return undefined; }
}
function affineLog(node: MathNode, scope: Record<string, number>, options: MathOptions): AffineLog | undefined {
  if (node.type === 'ParenthesisNode') return affineLog((node as ParenthesisNode).content, scope, options);
  if (node.type === 'FunctionNode') {
    const fn = node as FunctionNode;
    if (fn.fn.type !== 'SymbolNode' || !['ln', 'log', 'log10'].includes(fn.fn.name)) return undefined;
    if (fn.args[1] && scalarConstant(fn.args[1], scope, options) === undefined) return undefined;
    const arg = asRational(fn.args[0], scope, options);
    if (!arg || arg.numerator.length !== 2 || arg.denominator.length !== 1 || arg.exclusions.length) return undefined;
    const argumentSlope = arg.numerator[1] / arg.denominator[0];
    const argumentIntercept = arg.numerator[0] / arg.denominator[0];
    return argumentSlope !== 0 && Number.isFinite(argumentSlope) && Number.isFinite(argumentIntercept)
      ? { scale: 1, offset: 0, argumentSlope, argumentIntercept } : undefined;
  }
  if (node.type !== 'OperatorNode') return undefined;
  const op = node as OperatorNode;
  const fn: string = op.fn;
  const left = affineLog(op.args[0], scope, options);
  if (fn === 'unaryPlus') return left;
  if (fn === 'unaryMinus') return left ? { ...left, scale: -left.scale, offset: -left.offset } : undefined;
  const right = affineLog(op.args[1], scope, options);
  const a = scalarConstant(op.args[0], scope, options);
  const b = scalarConstant(op.args[1], scope, options);
  if (fn === 'add') {
    if (left && b !== undefined) return { ...left, offset: left.offset + b };
    if (right && a !== undefined) return { ...right, offset: right.offset + a };
  } else if (fn === 'subtract') {
    if (left && b !== undefined) return { ...left, offset: left.offset - b };
    if (right && a !== undefined) return { ...right, scale: -right.scale, offset: a - right.offset };
  } else if (fn === 'multiply') {
    if (left && b !== undefined) return { ...left, scale: left.scale * b, offset: left.offset * b };
    if (right && a !== undefined) return { ...right, scale: right.scale * a, offset: right.offset * a };
  } else if (fn === 'divide' && left && b !== undefined && b !== 0) return { ...left, scale: left.scale / b, offset: left.offset / b };
  return undefined;
}

export function detectReciprocalAsymptotes(raw: string, constants: ConstantValues, options?: MathOptions): ExtendedAsymptotes {
  const modes = resolveOptions(options);
  // Shared validation prevents metadata for invalid or unsupported expressions/constants.
  if (!compileFunction(raw, constants, 'en', modes).valid) return {};
  try {
    const scope = readConstants(constants, modes);
    const node = parseExpression(raw);
    const rational = asRational(node, scope, modes);
    if (rational) return rationalMetadata(rational);
    const log = affineLog(node, scope, modes);
    if (log && log.scale !== 0) {
      const vertical = -log.argumentIntercept / log.argumentSlope;
      if (Number.isFinite(vertical)) return { vertical, verticals: [vertical] };
    }
  } catch { /* Unsupported forms have no asserted metadata. */ }
  return {};
}
