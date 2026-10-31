import type { GraphAffine, TransformStep } from '../types';

export const IDENTITY_AFFINE: GraphAffine = { ax: 1, bx: 0, ay: 1, by: 0 };

const near = (value: number, target: number) => Math.abs(value - target) < 1e-9;

export function composeSteps(steps: TransformStep[]): GraphAffine {
  return steps.reduce<GraphAffine>((state, step) => {
    const next = { ...state };
    switch (step.kind) {
      case 'translate':
        next.bx += step.dx ?? 0;
        next.by += step.dy ?? 0;
        break;
      case 'scale-x': {
        const factor = step.factor ?? 1;
        next.ax *= factor;
        next.bx *= factor;
        break;
      }
      case 'scale-y': {
        const factor = step.factor ?? 1;
        next.ay *= factor;
        next.by *= factor;
        break;
      }
      case 'reflect-x':
        next.ay *= -1;
        next.by *= -1;
        break;
      case 'reflect-y':
        next.ax *= -1;
        next.bx *= -1;
        break;
      case 'reflect-vertical':
        next.ax *= -1;
        next.bx = 2 * (step.c ?? 0) - next.bx;
        break;
      case 'reflect-horizontal':
        next.ay *= -1;
        next.by = 2 * (step.c ?? 0) - next.by;
        break;
    }
    return next;
  }, IDENTITY_AFFINE);
}

export function evaluateAffine(
  evaluator: (x: number) => number,
  affine: GraphAffine,
  x: number,
): number {
  if (near(affine.ax, 0)) return Number.NaN;
  const value = evaluator((x - affine.bx) / affine.ax);
  return Number.isFinite(value) ? affine.ay * value + affine.by : Number.NaN;
}

export function numberToLatex(value: number): string {
  if (!Number.isFinite(value)) return '\\text{undefined}';
  if (near(value, 0)) return '0';
  if (Number.isInteger(value)) return String(value);

  const sign = value < 0 ? '-' : '';
  const absolute = Math.abs(value);
  for (let denominator = 2; denominator <= 10000; denominator += 1) {
    const numerator = Math.round(absolute * denominator);
    if (Math.abs(numerator / denominator - absolute) < 1e-10) {
      return `${sign}\\frac{${numerator}}{${denominator}}`;
    }
  }
  return `${sign}${absolute.toPrecision(10).replace(/0+$/, '').replace(/\\.$/, '')}`;
}

function signedLatex(value: number): string {
  if (near(value, 0)) return '';
  return value < 0 ? `-${numberToLatex(Math.abs(value))}` : `+${numberToLatex(value)}`;
}

function shiftedXLatex(bx: number): string {
  if (near(bx, 0)) return 'x';
  return bx < 0 ? `x+${numberToLatex(Math.abs(bx))}` : `x-${numberToLatex(bx)}`;
}

export function affineFormula(functionName: string, affine: GraphAffine): string {
  const inner = near(affine.ax, 1)
    ? shiftedXLatex(affine.bx)
    : `\\frac{${shiftedXLatex(affine.bx)}}{${numberToLatex(affine.ax)}}`;

  const outer = near(affine.ay, 1)
    ? `${functionName}\\!\\left(${inner}\\right)`
    : near(affine.ay, -1)
      ? `-${functionName}\\!\\left(${inner}\\right)`
      : `${numberToLatex(affine.ay)}${functionName}\\!\\left(${inner}\\right)`;

  return `${outer}${signedLatex(affine.by)}`;
}

export function isIdentity(affine: GraphAffine): boolean {
  return near(affine.ax, 1) && near(affine.bx, 0) && near(affine.ay, 1) && near(affine.by, 0);
}

export function transformAsymptotes(
  original: { vertical?: number; horizontal?: number },
  affine: GraphAffine,
): { vertical?: number; horizontal?: number } {
  return {
    vertical:
      original.vertical === undefined ? undefined : affine.ax * original.vertical + affine.bx,
    horizontal:
      original.horizontal === undefined ? undefined : affine.ay * original.horizontal + affine.by,
  };
}
