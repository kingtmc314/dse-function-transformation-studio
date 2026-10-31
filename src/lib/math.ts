import { all, create } from 'mathjs';
import type { Asymptotes } from '../types';

const math = create(all, { number: 'number', predictable: true });
const standardFunctions = new Set(['abs', 'acos', 'asin', 'atan', 'ceil', 'cos', 'exp', 'floor', 'log', 'max', 'min', 'round', 'sin', 'sqrt', 'tan']);

export interface CompiledFunction {
  valid: boolean;
  evaluator: (x: number) => number;
  normalized: string;
  latex: string;
  message?: string;
}

export type ConstantValues = Record<'k' | 'p' | 'q' | 'm' | 'n', string>;
export type MathLanguage = 'zh' | 'en';

function insertImplicitMultiplication(source: string): string {
  const namedProducts = source.replace(/\b([A-Za-z]+)\s*\(/g, (match, name: string) => (
    standardFunctions.has(name.toLowerCase()) ? `${name}(` : `${name}*(`
  ));
  return namedProducts
    .replace(/([0-9)])(?=(?:abs|cos|exp|log|sin|sqrt|tan)\b)/gi, '$1*')
    .replace(/\b([kpmnx])x\b/gi, '$1*x')
    .replace(/(\d|\))\s*\(/g, '$1*(');
}

export function normalizeExpression(raw: string): string {
  const basic = raw
    .trim()
    .replace(/^\s*(?:y|f\s*\(\s*x\s*\))\s*=\s*/i, '')
    .replace(/[×⋅]/g, '*')
    .replace(/π/g, 'pi')
    .replace(/√\s*\(/g, 'sqrt(')
    .replace(/\bln\s*\(/gi, 'log(')
    .replace(/\|([^|]+)\|/g, 'abs($1)');
  return insertImplicitMultiplication(basic);
}

function readConstants(constants: ConstantValues): Record<string, number> {
  const numeric: Record<string, number> = { pi: Math.PI, e: Math.E };
  (Object.keys(constants) as Array<keyof ConstantValues>).forEach((key) => {
    const value = constants[key].trim() || '0';
    const parsed = math.evaluate(normalizeExpression(value), numeric);
    if (typeof parsed !== 'number' || !Number.isFinite(parsed)) {
      throw new Error('constant');
    }
    numeric[key] = parsed;
  });
  return numeric;
}

function localMessage(language: MathLanguage, chinese: string, english: string): string {
  return language === 'zh' ? chinese : english;
}

export function expressionToLatex(raw: string): string {
  const normalized = normalizeExpression(raw);
  if (!normalized) return '\\text{—}';
  try {
    return math.parse(normalized).toTex({ parenthesis: 'keep', implicit: 'show' });
  } catch {
    return normalized.replace(/_/g, '\\_');
  }
}

export function compileFunction(
  raw: string,
  constants: ConstantValues,
  language: MathLanguage = 'zh',
): CompiledFunction {
  const normalized = normalizeExpression(raw);
  if (!normalized) {
    return {
      valid: false,
      normalized,
      latex: '\\text{—}',
      evaluator: () => Number.NaN,
      message: localMessage(language, '請先輸入函數。', 'Enter a function first.'),
    };
  }
  if (/[;{}]/.test(normalized) || /\b(?:import|createUnit|evaluate)\b/i.test(normalized)) {
    return {
      valid: false,
      normalized,
      latex: expressionToLatex(normalized),
      evaluator: () => Number.NaN,
      message: localMessage(language, '函數只可包含數學運算、x、常數和標準函數。', 'Use mathematical operations, x, constants, and standard functions only.'),
    };
  }
  try {
    const constantScope = readConstants(constants);
    const compiled = math.compile(normalized);
    const evaluator = (x: number) => {
      try {
        const result = compiled.evaluate({ ...constantScope, x });
        return typeof result === 'number' && Number.isFinite(result) ? result : Number.NaN;
      } catch {
        return Number.NaN;
      }
    };
    return { valid: true, evaluator, normalized, latex: expressionToLatex(normalized) };
  } catch {
    return {
      valid: false,
      normalized,
      latex: expressionToLatex(normalized),
      evaluator: () => Number.NaN,
      message: localMessage(language, '無法讀取這個函數或常數。請檢查括號和數學符號。', 'The function or a constant could not be read. Check parentheses and mathematical symbols.'),
    };
  }
}

function evaluateOffset(raw: string, constants: ConstantValues): number | undefined {
  try {
    const value = math.evaluate(normalizeExpression(raw), readConstants(constants));
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function stableHorizontalValue(evaluator: (x: number) => number): number | undefined {
  const positive = evaluator(1_000_000);
  const negative = evaluator(-1_000_000);
  if (!Number.isFinite(positive) || !Number.isFinite(negative)) return undefined;
  if (Math.max(Math.abs(positive), Math.abs(negative)) > 1_000_000) return undefined;
  if (Math.abs(positive - negative) > 1e-4) return undefined;
  const value = (positive + negative) / 2;
  return Number(value.toFixed(10));
}

export function detectReciprocalAsymptotes(
  raw: string,
  constants: ConstantValues,
): Asymptotes {
  const normalized = normalizeExpression(raw).replace(/\s+/g, '');
  const denominator = normalized.match(/\/\(?x(?:([+-])([^)]*))?\)?/);
  const logarithm = normalized.match(/(?:^|[^a-z])log\(?x(?:([+-])([^)]*))?\)?/i);
  const match = denominator ?? logarithm;
  if (!match) return {};

  let vertical = 0;
  if (match[1] && match[2]) {
    const offset = evaluateOffset(match[2], constants);
    if (offset !== undefined) vertical = match[1] === '-' ? offset : -offset;
  }
  if (!denominator) return { vertical };

  const compiled = compileFunction(raw, constants, 'en');
  const horizontal = compiled.valid ? stableHorizontalValue(compiled.evaluator) : undefined;
  return { vertical, horizontal };
}
