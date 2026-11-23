import type { AnimationFrame, Asymptotes, GraphAffine, TransformStep } from '../types';

export const IDENTITY_AFFINE: GraphAffine = { ax: 1, bx: 0, ay: 1, by: 0 };

const near = (value: number, target: number) => target === 0 ? value === 0 : Math.abs(value - target) < 1e-12;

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
  if (affine.ax === 0 || !Object.values(affine).every(Number.isFinite)) return Number.NaN;
  const value = evaluator((x - affine.bx) / affine.ax);
  const result = affine.ay * value + affine.by;
  return Number.isFinite(value) && Number.isFinite(result) ? result : Number.NaN;
}

export function numberToLatex(value: number): string {
  if (!Number.isFinite(value)) return '\\text{undefined}';
  if (near(value, 0)) return '0';
  if (Number.isInteger(value) && Math.abs(value) < 1e21) return String(value);

  const sign = value < 0 ? '-' : '';
  const absolute = Math.abs(value);
  const integer = Math.round(absolute);
  if (integer > 0 && absolute < 1e21 && Math.abs(integer - absolute) < Math.min(1e-10, absolute * 1e-10)) return `${sign}${integer}`;
  for (let denominator = 2; absolute < 1e12 && denominator <= 10000; denominator += 1) {
    const numerator = Math.round(absolute * denominator);
    if (numerator > 0 && Math.abs(numerator / denominator - absolute) < Math.min(1e-10, absolute * 1e-10)) {
      let a = numerator;
      let b = denominator;
      while (b !== 0) [a, b] = [b, a % b];
      return `${sign}\\frac{${numerator / a}}{${denominator / a}}`;
    }
  }
  const text = Number(absolute.toPrecision(12)).toString();
  const [mantissa, exponent] = text.split('e');
  return exponent ? `${sign}${mantissa}\\times 10^{${Number(exponent)}}` : `${sign}${text}`;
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
  original: Asymptotes,
  affine: GraphAffine,
): Asymptotes {
  return {
    vertical:
      original.vertical === undefined ? undefined : affine.ax * original.vertical + affine.bx,
    horizontal:
      original.horizontal === undefined ? undefined : affine.ay * original.horizontal + affine.by,
    verticals: original.verticals?.map((x) => affine.ax * x + affine.bx),
    horizontals: original.horizontals?.map((y) => affine.ay * y + affine.by),
    obliques: affine.ax === 0 ? [] : original.obliques?.map(({ slope, intercept }) => ({
      slope: affine.ay * slope / affine.ax,
      intercept: affine.ay * intercept + affine.by - affine.ay * slope * affine.bx / affine.ax,
    })),
    holes: original.holes?.map(({ x, y }) => ({ x: affine.ax * x + affine.bx, y: affine.ay * y + affine.by })),
  };
}

/** Point-coordinate interpolation remains defined at the midpoint of a reflection. */
export function interpolateAffine(from: GraphAffine, to: GraphAffine, progress: number): GraphAffine {
  const t = Math.min(1, Math.max(0, progress));
  return {
    ax: from.ax + (to.ax - from.ax) * t,
    bx: from.bx + (to.bx - from.bx) * t,
    ay: from.ay + (to.ay - from.ay) * t,
    by: from.by + (to.by - from.by) * t,
  };
}

export function animationFrameAt(steps: TransformStep[], position: number): AnimationFrame {
  const bounded = Math.min(steps.length, Math.max(0, position));
  const stage = Math.ceil(bounded);
  if (stage === 0) return { from: IDENTITY_AFFINE, to: IDENTITY_AFFINE, progress: 1, stage: 0 };
  return {
    from: composeSteps(steps.slice(0, stage - 1)),
    to: composeSteps(steps.slice(0, stage)),
    progress: bounded - (stage - 1),
    stage,
  };
}
