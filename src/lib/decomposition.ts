import { all, create, isBigNumber, type MathNode } from 'mathjs';
import type { GraphAffine, TransformStep } from '../types';
import { resolveConstantValues, type ConstantValues, type MathOptions } from './math';
import { affineFormula, composeSteps, numberToLatex } from './transforms';

// Parse literals as BigNumbers so integer/decimal spelling is not first rounded
// by IEEE-754. Arithmetic below still uses our exact rational implementation.
const parser = create(all, { number: 'BigNumber', precision: 64, predictable: true });

export type GuideLanguage = 'zh' | 'en';

export interface TargetAnalysis {
  valid: boolean;
  /** Coordinate convention: (x, y) -> (ax*x + bx, ay*y + by). */
  affine?: GraphAffine;
  steps?: TransformStep[];
  /** English diagnostic; use localizeTargetMessage for the selected UI language. */
  message?: string;
}

const messages = {
  empty: ['請先輸入目標公式。', 'Enter a target formula first.'],
  syntax: ['無法讀取公式。請檢查括號，並使用一般數學符號。', 'The formula could not be read. Check parentheses and use ordinary mathematical notation.'],
  function: ['目標必須恰好包含一次 f，形式為 A f(Bx+C)+D。', 'The target must contain exactly one f, in the form A f(Bx+C)+D.'],
  inner: ['不支援非線性的內部式；f 的輸入必須為 Bx+C。', 'Nonlinear inner arguments are unsupported; the argument of f must be Bx+C.'],
  outer: ['不支援非線性的外部式或函數外的 x；外部式必須為 A f(Bx+C)+D。', 'Nonlinear outer expressions or x outside f are unsupported; use A f(Bx+C)+D.'],
  zeroB: ['不支援 B=0：內部式沒有 x，不能分解為可逆的水平變換。', 'B=0 is unsupported: the argument has no x, so there is no invertible horizontal transformation.'],
  zeroA: ['不支援 A=0：原圖像被壓成常數，不能分解為可逆的垂直變換。', 'A=0 is unsupported: the original graph collapses to a constant, so there is no invertible vertical transformation.'],
  constant: ['無法讀取共享常數。請檢查原函數區的常數設定、三角／對數模式及循環定義；兩處採用相同數值。', 'Shared constants could not be read. Check the original-function constant settings, trig/log modes and circular definitions; both use the same values.'],
  operation: ['不支援這個運算。只可用數字、常數、括號、加減乘除、常數的次方、sqrt 或 abs。', 'This operation is unsupported. Use numbers, constants, parentheses, arithmetic, constant powers, sqrt or abs.'],
  division: ['不支援除以零或含變數的分母。', 'Division by zero or a variable denominator is unsupported.'],
  range: ['數值過大、過小或算式過長；請先簡化目標式。', 'The values are too large or small, or the expression is too long; simplify the target first.'],
} satisfies Record<string, readonly [string, string]>;

type ErrorKey = keyof typeof messages;

class AnalysisError extends Error {
  constructor(readonly key: ErrorKey) {
    super(messages[key][1]);
  }
}

export function localizeTargetMessage(message: string | undefined, language: GuideLanguage): string {
  if (!message) return '';
  const entry = Object.values(messages).find((item) => item[1] === message);
  return entry ? entry[language === 'zh' ? 0 : 1] : message;
}

// Rational arithmetic avoids a false B != 0 for inputs such as 0.1+0.2-0.3.
// Irrational constants (sqrt, pi, e) are represented by their finite JS approximation.
class Rational {
  readonly n: bigint;
  readonly d: bigint;

  constructor(n: bigint, d: bigint = 1n) {
    if (d === 0n) throw new AnalysisError('division');
    if (n.toString().length > 2048 || d.toString().length > 2048) throw new AnalysisError('range');
    if (d < 0n) { n = -n; d = -d; }
    let a = n < 0n ? -n : n;
    let b = d;
    while (b !== 0n) { const remainder = a % b; a = b; b = remainder; }
    this.n = n / a;
    this.d = d / a;
  }

  static read(value: string): Rational {
    const match = value.match(/^([+-]?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/i);
    if (!match) throw new AnalysisError('constant');
    const decimals = match[3] ?? '';
    const exponent = Number(match[4] ?? 0) - decimals.length;
    if (Math.abs(exponent) > 300 || match[2].length + decimals.length > 300) throw new AnalysisError('range');
    const n = BigInt(`${match[1]}${match[2]}${decimals}`);
    return exponent >= 0
      ? new Rational(n * 10n ** BigInt(exponent))
      : new Rational(n, 10n ** BigInt(-exponent));
  }

  add(other: Rational): Rational { return new Rational(this.n * other.d + other.n * this.d, this.d * other.d); }
  negate(): Rational { return new Rational(-this.n, this.d); }
  multiply(other: Rational): Rational { return new Rational(this.n * other.n, this.d * other.d); }
  divide(other: Rational): Rational { return new Rational(this.n * other.d, this.d * other.n); }
  get zero(): boolean { return this.n === 0n; }
  get one(): boolean { return this.n === this.d; }
  get negative(): boolean { return this.n < 0n; }
  abs(): Rational { return this.negative ? this.negate() : this; }
  number(): number {
    // Bound numerator and denominator independently to keep Number conversion finite.
    const value = Number(this.n) / Number(this.d);
    if (!Number.isFinite(value) || (!this.zero && value === 0)) throw new AnalysisError('range');
    return value;
  }
  power(exponent: Rational): Rational {
    if (exponent.d !== 1n || exponent.n < -64n || exponent.n > 64n) throw new AnalysisError('operation');
    if (exponent.n < 0n) return new Rational(this.d ** -exponent.n, this.n ** -exponent.n);
    return new Rational(this.n ** exponent.n, this.d ** exponent.n);
  }
}

const ZERO = new Rational(0n);
const ONE = new Rational(1n);
type Linear = { coefficient: Rational; offset: Rational };
const constant = (offset: Rational): Linear => ({ coefficient: ZERO, offset });
const variable: Linear = { coefficient: ONE, offset: ZERO };
const constantNames = new Set(['k', 'p', 'q', 'm', 'n']);

/** Normalize only mathematical typography and DSE juxtaposition; never eval input. */
function normalizeTarget(raw: string): string {
  return raw.trim()
    .replace(/^\s*(?:[gfy]\s*\(\s*x\s*\)|y)\s*=\s*/i, '')
    .replace(/[−–]/g, '-')
    .replace(/[×⋅·]/g, '*')
    .replace(/[÷]/g, '/')
    .replace(/π/g, 'pi')
    .replace(/\b([kpmnqx]{2,})\b/g, (word) => word.split('').join('*'))
    .replace(/\b([kpmnqx])\s*\(/g, '$1*(');
}

function checkedParse(raw: string): MathNode {
  if (raw.length > 2000) throw new AnalysisError('range');
  try {
    const node = parser.parse(normalizeTarget(raw));
    let count = 0;
    node.traverse(() => { count += 1; });
    if (count > 300) throw new AnalysisError('range');
    return node;
  } catch (error) {
    if (error instanceof AnalysisError) throw error;
    throw new AnalysisError('syntax');
  }
}

function constantResolver(values: ConstantValues, options?: MathOptions): (name: string) => Rational {
  const numeric: Record<string, number> = { pi: Math.PI, e: Math.E };
  return (name: string) => {
    if (!constantNames.has(name) && name !== 'pi' && name !== 'e') throw new AnalysisError('constant');
    if (!Object.hasOwn(numeric, name)) {
      try { Object.assign(numeric, resolveConstantValues(values, options, [name as keyof ConstantValues])); }
      catch { throw new AnalysisError('constant'); }
    }
    const value = numeric[name];
    if (!Number.isFinite(value)) throw new AnalysisError('constant');
    return Rational.read(String(value));
  };
}

function readLinear(
  node: MathNode,
  resolve: (name: string) => Rational,
  mode: 'inner' | 'outer' | 'constant',
): Linear {
  if (node.type === 'ParenthesisNode') {
    return readLinear((node as MathNode & { content: MathNode }).content, resolve, mode);
  }
  if (node.type === 'ConstantNode') {
    const value = (node as MathNode & { value: unknown }).value;
    if (!isBigNumber(value) && (typeof value !== 'number' || !Number.isFinite(value))) throw new AnalysisError('operation');
    return constant(Rational.read(String(value)));
  }
  if (node.type === 'SymbolNode') {
    const name = (node as MathNode & { name: string }).name;
    if (name === 'x') {
      if (mode === 'inner') return variable;
      throw new AnalysisError(mode === 'constant' ? 'constant' : 'outer');
    }
    return constant(resolve(name));
  }
  if (node.type === 'FunctionNode') {
    const fn = node as MathNode & { fn: MathNode & { name?: string }; args: MathNode[] };
    if (fn.fn.type !== 'SymbolNode') throw new AnalysisError('operation');
    if (fn.fn.name === 'f') {
      if (mode !== 'outer' || fn.args.length !== 1) throw new AnalysisError('function');
      return variable;
    }
    if (!['sqrt', 'abs'].includes(fn.fn.name ?? '') || fn.args.length !== 1) throw new AnalysisError('operation');
    const argument = readLinear(fn.args[0], resolve, mode);
    if (!argument.coefficient.zero) throw new AnalysisError(mode === 'constant' ? 'constant' : mode);
    if (fn.fn.name === 'abs') return constant(argument.offset.abs());
    const value = Math.sqrt(argument.offset.number());
    if (!Number.isFinite(value)) throw new AnalysisError('constant');
    return constant(Rational.read(String(value)));
  }
  if (node.type !== 'OperatorNode') throw new AnalysisError('operation');
  const operator = node as MathNode & { fn: string; args: MathNode[] };
  const args = operator.args.map((argument) => readLinear(argument, resolve, mode));
  if (operator.fn === 'unaryPlus' && args.length === 1) return args[0];
  if (operator.fn === 'unaryMinus' && args.length === 1) {
    return { coefficient: args[0].coefficient.negate(), offset: args[0].offset.negate() };
  }
  if (args.length !== 2) throw new AnalysisError('operation');
  const [left, right] = args;
  switch (operator.fn) {
    case 'add':
    case 'subtract': {
      const sign = operator.fn === 'add' ? ONE : ONE.negate();
      return {
        coefficient: left.coefficient.add(right.coefficient.multiply(sign)),
        offset: left.offset.add(right.offset.multiply(sign)),
      };
    }
    case 'multiply':
      if (!left.coefficient.zero && !right.coefficient.zero) throw new AnalysisError(mode === 'constant' ? 'constant' : mode);
      return {
        coefficient: left.coefficient.multiply(right.offset).add(right.coefficient.multiply(left.offset)),
        offset: left.offset.multiply(right.offset),
      };
    case 'divide':
      if (!right.coefficient.zero || right.offset.zero) throw new AnalysisError('division');
      return { coefficient: left.coefficient.divide(right.offset), offset: left.offset.divide(right.offset) };
    case 'pow':
      if (!right.coefficient.zero) throw new AnalysisError(mode === 'constant' ? 'constant' : mode);
      if (right.offset.one) return left;
      if (right.offset.zero) return constant(ONE);
      if (!left.coefficient.zero) throw new AnalysisError(mode === 'constant' ? 'constant' : mode);
      return constant(left.offset.power(right.offset));
    default:
      throw new AnalysisError('operation');
  }
}

let targetSerial = 0;

/**
 * Recognize exactly one f with affine inner and outer expressions. Returns the
 * canonical EXECUTION order, not the order in which symbols appear in the formula.
 * Each call creates fresh ids. No code compilation or mathjs evaluate is used.
 */
export function analyzeTarget(raw: string, constants: ConstantValues, options?: MathOptions): TargetAnalysis {
  if (!raw.trim()) return { valid: false, message: messages.empty[1] };
  try {
    const root = checkedParse(raw);
    const functions: Array<MathNode & { args: MathNode[] }> = [];
    root.traverse((node) => {
      if (node.type === 'FunctionNode') {
        const fn = node as MathNode & { fn: MathNode & { name?: string }; args: MathNode[] };
        if (fn.fn.type === 'SymbolNode' && fn.fn.name === 'f') functions.push(fn);
      }
    });
    if (functions.length !== 1 || functions[0].args.length !== 1) throw new AnalysisError('function');
    const resolve = constantResolver(constants, options);
    const inner = readLinear(functions[0].args[0], resolve, 'inner');
    const outer = readLinear(root, resolve, 'outer');
    const B = inner.coefficient;
    const C = inner.offset;
    const A = outer.coefficient;
    const D = outer.offset;
    if (B.zero) throw new AnalysisError('zeroB');
    if (A.zero) throw new AnalysisError('zeroA');
    const horizontalScale = ONE.divide(B.abs());
    const horizontalTranslation = C.negate().divide(B);
    const affine: GraphAffine = {
      ax: ONE.divide(B).number(), bx: horizontalTranslation.number(),
      ay: A.number(), by: D.number(),
    };
    targetSerial += 1;
    const steps: TransformStep[] = [];
    const append = (step: Omit<TransformStep, 'id'>) => {
      steps.push({ ...step, id: `target-${targetSerial}-${steps.length + 1}` });
    };
    if (!horizontalScale.one) append({ kind: 'scale-x', factor: horizontalScale.number() });
    if (B.negative) append({ kind: 'reflect-y' });
    if (!horizontalTranslation.zero) append({ kind: 'translate', dx: horizontalTranslation.number(), dy: 0 });
    if (!A.abs().one) append({ kind: 'scale-y', factor: A.abs().number() });
    if (A.negative) append({ kind: 'reflect-x' });
    if (!D.zero) append({ kind: 'translate', dx: 0, dy: D.number() });
    return { valid: true, affine, steps };
  } catch (error) {
    return { valid: false, message: error instanceof AnalysisError ? error.message : messages.syntax[1] };
  }
}

/** Plain prose numbers: unlike numberToLatex, this never emits TeX commands. */
export function guideNumber(value: number): string {
  if (!Number.isFinite(value)) return 'undefined';
  if (Object.is(value, -0) || value === 0) return '0';
  if (Number.isInteger(value)) return String(value);
  for (let denominator = 2; denominator <= 10000; denominator += 1) {
    const numerator = Math.round(value * denominator);
    if (numerator !== 0 && Math.abs(numerator / denominator - value) < Math.min(1e-10, Math.abs(value) * 1e-10)) return `${numerator}/${denominator}`;
  }
  return Number(value.toPrecision(10)).toString();
}

function linearLatex(coefficient: number, name: string, offset: number): string {
  const leading = coefficient === 0 ? '' : coefficient === 1 ? name : coefficient === -1 ? `-${name}` : `${numberToLatex(coefficient)}${name}`;
  if (offset === 0) return leading || '0';
  if (!leading) return numberToLatex(offset);
  return `${leading}${offset < 0 ? '-' : '+'}${numberToLatex(Math.abs(offset))}`;
}

export function coordinateMapLatex(affine: GraphAffine): string {
  return `(x,y)\\longmapsto\\left(${linearLatex(affine.ax, 'x', affine.bx)},\\;${linearLatex(affine.ay, 'y', affine.by)}\\right)`;
}

export interface StepExplanation {
  title: string;
  description: string;
  warning: string;
  recurrence: string;
  coordinateMap: string;
}

export function explainStep(step: TransformStep, stage: number, language: GuideLanguage): StepExplanation {
  const t = (zh: string, en: string) => language === 'zh' ? zh : en;
  let title = '';
  let description = '';
  let warning = '';
  switch (step.kind) {
    case 'translate': {
      const dx = step.dx ?? 0;
      const dy = step.dy ?? 0;
      title = t('平移', 'Translation');
      const directions: string[] = [];
      if (dx !== 0) directions.push(t(`向${dx > 0 ? '右' : '左'}平移 ${guideNumber(Math.abs(dx))} 單位`, `translate ${guideNumber(Math.abs(dx))} units ${dx > 0 ? 'right' : 'left'}`));
      if (dy !== 0) directions.push(t(`向${dy > 0 ? '上' : '下'}平移 ${guideNumber(Math.abs(dy))} 單位`, `translate ${guideNumber(Math.abs(dy))} units ${dy > 0 ? 'up' : 'down'}`));
      description = directions.length ? `${directions.join(t('，並', ', and '))}${t('。', '.')}` : t('平移量為零；圖像不變。', 'Both translation amounts are zero; the graph is unchanged.');
      warning = t('水平平移在函數內，符號與方向相反；垂直平移在函數外，符號與方向相同。先移動目前的圖像，不要重新移動原圖。', 'A horizontal translation goes inside the function with the opposite sign; a vertical translation goes outside with the same sign. Move the current graph, not the original again.');
      break;
    }
    case 'scale-x':
    case 'scale-y': {
      const horizontal = step.kind === 'scale-x';
      const factor = step.factor ?? 1;
      const axis = horizontal ? 'x' : 'y';
      title = t(`${horizontal ? '水平' : '垂直'}伸縮`, `${horizontal ? 'Horizontal' : 'Vertical'} scaling`);
      description = t(`以${axis}座標的伸縮比例 ${guideNumber(Math.abs(factor))}，把目前圖像沿 ${axis} 軸${Math.abs(factor) > 1 ? '放大' : Math.abs(factor) < 1 ? '縮小' : '保持原比例'}${factor < 0 ? `，並關於 ${horizontal ? 'y' : 'x'} 軸反射` : ''}。`, `Scale the current graph parallel to the ${axis}-axis by factor ${guideNumber(Math.abs(factor))}${factor < 0 ? `, and reflect in the ${horizontal ? 'y' : 'x'}-axis` : ''}${Math.abs(factor) === 1 ? ' (no size change)' : Math.abs(factor) > 1 ? ' (enlargement)' : ' (reduction)'}.`);
      warning = horizontal
        ? t('水平比例乘在 x 座標；函數內部的 x 係數卻是它的倒數。不要把內部係數直接當作水平放大倍數。', 'The horizontal factor multiplies x-coordinates; the coefficient of x inside the function is its reciprocal. Do not use the inside coefficient as the horizontal scale factor.')
        : t('垂直比例乘在 y 座標及整個前一步函數的外部，包括之前已加入的垂直平移。', 'The vertical factor multiplies y-coordinates and the entire previous function outside, including any earlier vertical translation.');
      break;
    }
    case 'reflect-x':
      title = t('關於 x 軸反射', 'Reflection in the x-axis');
      description = t('把目前圖像關於 x 軸反射；x 座標不變，y 座標變號。', 'Reflect the current graph in the x-axis; keep x and negate y.');
      warning = t('負號在整個前一步函數外，包括先前的垂直平移；不是把函數內的 x 變號。', 'Negate the entire previous function outside, including previous vertical shifts; do not negate x inside.');
      break;
    case 'reflect-y':
      title = t('關於 y 軸反射', 'Reflection in the y-axis');
      description = t('把目前圖像關於 y 軸反射；x 座標變號，y 座標不變。', 'Reflect the current graph in the y-axis; negate x and keep y.');
      warning = t('把前一步函數的輸入 x 變為 −x；負號在函數內，不是在函數外。', 'Replace the input x of the previous function by −x; the minus sign is inside, not outside.');
      break;
    case 'reflect-vertical': {
      const c = step.c ?? 0;
      title = t(`關於直線 x=${guideNumber(c)} 反射`, `Reflection in the line x=${guideNumber(c)}`);
      description = t(`把目前圖像關於鉛垂線 x=${guideNumber(c)} 反射；兩點的 x 座標平均值為 ${guideNumber(c)}，y 不變。`, `Reflect the current graph in the vertical line x=${guideNumber(c)}; corresponding x-coordinates have mean ${guideNumber(c)}, while y is unchanged.`);
      warning = t('鉛垂反射線改變函數內的輸入；使用 2c−x，不是 c−x，也不是函數外的負號。', 'A vertical mirror changes the input inside: use 2c−x, not c−x and not an outside minus sign.');
      break;
    }
    case 'reflect-horizontal': {
      const c = step.c ?? 0;
      title = t(`關於直線 y=${guideNumber(c)} 反射`, `Reflection in the line y=${guideNumber(c)}`);
      description = t(`把目前圖像關於水平線 y=${guideNumber(c)} 反射；兩點的 y 座標平均值為 ${guideNumber(c)}，x 不變。`, `Reflect the current graph in the horizontal line y=${guideNumber(c)}; corresponding y-coordinates have mean ${guideNumber(c)}, while x is unchanged.`);
      warning = t('水平反射線改變函數外的輸出；使用 2c 減去整個前一步函數，不是 c 減去函數。', 'A horizontal mirror changes the output outside: subtract the entire previous function from 2c, not from c.');
      break;
    }
  }
  const affine = composeSteps([step]);
  const previous = `g_{${stage - 1}}`;
  let recurrenceBody = affineFormula(previous, affine);
  if (step.kind === 'reflect-y') recurrenceBody = `${previous}\\!\\left(-x\\right)`;
  if (step.kind === 'reflect-vertical') {
    recurrenceBody = `${previous}\\!\\left(${linearLatex(-1, 'x', 2 * (step.c ?? 0))}\\right)`;
  }
  if (step.kind === 'reflect-horizontal') {
    const offset = 2 * (step.c ?? 0);
    recurrenceBody = `${offset === 0 ? '' : numberToLatex(offset)}-${previous}\\!\\left(x\\right)`;
  }
  return {
    title, description, warning,
    recurrence: `g_{${stage - 1}}\\longrightarrow g_{${stage}},\\qquad g_{${stage}}(x)=${recurrenceBody}`,
    coordinateMap: coordinateMapLatex(affine),
  };
}
