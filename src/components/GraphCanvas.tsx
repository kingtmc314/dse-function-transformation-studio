import { useId, useMemo, useRef } from 'react';
import type { Asymptotes, GraphRange, TransformStep } from '../types';
import { composeSteps, evaluateAffine, transformAsymptotes } from '../lib/transforms';

const VIEWBOX = { width: 900, height: 560, left: 58, right: 22, top: 24, bottom: 52 };

interface GraphCanvasProps {
  evaluator: (x: number) => number;
  steps: TransformStep[];
  range: GraphRange;
  onRangeChange: (next: GraphRange) => void;
  showIntermediate: boolean;
  originalAsymptotes: Asymptotes;
  language: 'zh' | 'en';
}

type Point = { x: number; y: number };
type MarkerKind = 'root' | 'yint' | 'max' | 'min' | 'inflect';
type Marker = Point & { kind: MarkerKind; label: string };

function niceStep(span: number): number {
  const target = span / 8;
  const exponent = Math.floor(Math.log10(target));
  const fraction = target / 10 ** exponent;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  return nice * 10 ** exponent;
}

function ticks(min: number, max: number): number[] {
  const step = niceStep(max - min);
  const first = Math.ceil(min / step) * step;
  const values: number[] = [];
  for (let value = first; value <= max + step * 0.001; value += step) {
    values.push(Number(value.toFixed(10)));
  }
  return values;
}

function tickText(value: number): string {
  if (Math.abs(value) < 1e-9) return '0';
  return Number(value.toFixed(5)).toString();
}

function pathFor(
  evaluator: (x: number) => number,
  range: GraphRange,
  toX: (value: number) => number,
  toY: (value: number) => number,
): string {
  const count = 960;
  const spanY = range.ymax - range.ymin;
  let previous: Point | undefined;
  let path = '';

  for (let index = 0; index <= count; index += 1) {
    const x = range.xmin + ((range.xmax - range.xmin) * index) / count;
    const y = evaluator(x);
    const drawable = Number.isFinite(y) && y > range.ymin - 1.5 * spanY && y < range.ymax + 1.5 * spanY;
    if (!drawable) {
      previous = undefined;
      continue;
    }
    const point = { x, y };
    const discontinuous = previous && Math.abs(point.y - previous.y) > spanY * 0.7;
    path += !previous || discontinuous ? `M ${toX(x)} ${toY(y)} ` : `L ${toX(x)} ${toY(y)} `;
    previous = point;
  }
  return path;
}

function bisect(evaluator: (x: number) => number, left: number, right: number): number {
  let a = left;
  let b = right;
  let fa = evaluator(a);
  for (let iteration = 0; iteration < 36; iteration += 1) {
    const mid = (a + b) / 2;
    const fm = evaluator(mid);
    if (!Number.isFinite(fm)) return mid;
    if (Math.abs(fm) < 1e-10) return mid;
    if (fa * fm <= 0) b = mid;
    else {
      a = mid;
      fa = fm;
    }
  }
  return (a + b) / 2;
}

function deDuplicate(points: Marker[], candidate: Marker, minXDistance: number): Marker[] {
  if (points.some((point) => Math.abs(point.x - candidate.x) < minXDistance && Math.abs(point.y - candidate.y) < minXDistance)) {
    return points;
  }
  return [...points, candidate];
}

function minimiseAbs(evaluator: (x: number) => number, left: number, right: number): number {
  let a = left;
  let b = right;
  for (let iteration = 0; iteration < 32; iteration += 1) {
    const third = (b - a) / 3;
    const x1 = a + third;
    const x2 = b - third;
    if (Math.abs(evaluator(x1)) < Math.abs(evaluator(x2))) b = x2;
    else a = x1;
  }
  return (a + b) / 2;
}

function analyseCurve(evaluator: (x: number) => number, range: GraphRange, prefix: string): Marker[] {
  const count = 320;
  const spanX = range.xmax - range.xmin;
  const spanY = range.ymax - range.ymin;
  const samples: Point[] = [];
  for (let index = 0; index <= count; index += 1) {
    const x = range.xmin + (spanX * index) / count;
    samples.push({ x, y: evaluator(x) });
  }

  let roots: Marker[] = [];
  for (let index = 1; index < samples.length; index += 1) {
    const previous = samples[index - 1];
    const current = samples[index];
    if (!Number.isFinite(previous.y) || !Number.isFinite(current.y)) continue;
    if (Math.max(Math.abs(previous.y), Math.abs(current.y)) > spanY * 4) continue;
    if (previous.y === 0 || current.y === 0 || previous.y * current.y < 0) {
      const x = bisect(evaluator, previous.x, current.x);
      const y = evaluator(x);
      if (Number.isFinite(y) && x > range.xmin && x < range.xmax) {
        roots = deDuplicate(roots, { x, y: 0, kind: 'root', label: '' }, spanX * 0.04);
      }
    }

    const next = samples[index + 1];
    if (next && Number.isFinite(next.y) && Math.abs(current.y) <= Math.abs(previous.y) && Math.abs(current.y) <= Math.abs(next.y)) {
      const x = minimiseAbs(evaluator, previous.x, next.x);
      const y = evaluator(x);
      if (Number.isFinite(y) && Math.abs(y) < Math.max(1e-7, spanY * 0.003)) {
        roots = deDuplicate(roots, { x, y: 0, kind: 'root', label: '' }, spanX * 0.04);
      }
    }
  }
  roots = roots.map((point, index) => ({ ...point, label: `${prefix}X${index + 1}` }));

  const markers: Marker[] = [...roots];
  const yAtOrigin = evaluator(0);
  if (Number.isFinite(yAtOrigin) && yAtOrigin >= range.ymin && yAtOrigin <= range.ymax) {
    markers.push({ x: 0, y: yAtOrigin, kind: 'yint', label: `${prefix}Y` });
  }

  const extrema: Marker[] = [];
  const inflections: Marker[] = [];
  for (let index = 2; index < samples.length - 2; index += 1) {
    const a = samples[index - 1];
    const b = samples[index];
    const c = samples[index + 1];
    const d = samples[index + 2];
    if (![a.y, b.y, c.y, d.y].every(Number.isFinite)) continue;
    if ([a.y, b.y, c.y, d.y].some((value) => Math.abs(value) > spanY * 3)) continue;

    const slopeBefore = b.y - a.y;
    const slopeAfter = c.y - b.y;
    if (slopeBefore > 0 && slopeAfter < 0) extrema.push({ x: b.x, y: b.y, kind: 'max', label: 'MAX' });
    if (slopeBefore < 0 && slopeAfter > 0) extrema.push({ x: b.x, y: b.y, kind: 'min', label: 'MIN' });

    const curvatureBefore = b.y - 2 * a.y + samples[index - 2].y;
    const curvatureAfter = d.y - 2 * c.y + b.y;
    if (curvatureBefore * curvatureAfter < 0) {
      inflections.push({ x: c.x, y: c.y, kind: 'inflect', label: 'I' });
    }
  }

  extrema.forEach((point, index) => {
    if (!markers.some((existing) => Math.abs(existing.x - point.x) < spanX * 0.05)) {
      markers.push({ ...point, label: `${prefix}${point.label}${index + 1}` });
    }
  });
  inflections.forEach((point, index) => {
    if (!markers.some((existing) => Math.abs(existing.x - point.x) < spanX * 0.05)) {
      markers.push({ ...point, label: `${prefix}${point.label}${index + 1}` });
    }
  });
  return markers.filter((point) => point.y >= range.ymin && point.y <= range.ymax);
}

function lineReference(steps: TransformStep[]): Array<{ direction: 'v' | 'h'; value: number }> {
  const lines: Array<{ direction: 'v' | 'h'; value: number }> = [];
  steps.forEach((step) => {
    if (step.kind === 'reflect-vertical') lines.push({ direction: 'v', value: step.c ?? 0 });
    if (step.kind === 'reflect-horizontal') lines.push({ direction: 'h', value: step.c ?? 0 });
  });
  return lines;
}

export function GraphCanvas({
  evaluator,
  steps,
  range,
  onRangeChange,
  showIntermediate,
  originalAsymptotes,
  language,
}: GraphCanvasProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<{ x: number; y: number; range: GraphRange } | null>(null);
  const clipId = useId().replace(/:/g, '');
  const plotWidth = VIEWBOX.width - VIEWBOX.left - VIEWBOX.right;
  const plotHeight = VIEWBOX.height - VIEWBOX.top - VIEWBOX.bottom;
  const affine = useMemo(() => composeSteps(steps), [steps]);
  const transformed = useMemo(
    () => (x: number) => evaluateAffine(evaluator, affine, x),
    [evaluator, affine],
  );
  const intermediate = useMemo(
    () => steps.slice(0, -1).map((_, index) => composeSteps(steps.slice(0, index + 1))),
    [steps],
  );

  const toX = (value: number) =>
    VIEWBOX.left + ((value - range.xmin) / (range.xmax - range.xmin)) * plotWidth;
  const toY = (value: number) =>
    VIEWBOX.top + ((range.ymax - value) / (range.ymax - range.ymin)) * plotHeight;
  const xTicks = ticks(range.xmin, range.xmax);
  const yTicks = ticks(range.ymin, range.ymax);
  const originalMarkers = useMemo(() => analyseCurve(evaluator, range, 'f'), [evaluator, range]);
  const resultMarkers = useMemo(() => analyseCurve(transformed, range, 'g'), [transformed, range]);
  const transformedAsymptotes = transformAsymptotes(originalAsymptotes, affine);
  const labels = language === 'zh'
    ? { original: '原始 f(x)', result: '變換後 g(x)', intermediate: '中間階段', drag: '拖曳平移 · 滾輪縮放', features: '圖像標記', roots: 'X₁…：x 截距', yint: 'Y：y 截距', extrema: 'MAX/MIN：極值', inflect: 'I：拐點' }
    : { original: 'Original f(x)', result: 'Result g(x)', intermediate: 'Intermediate', drag: 'Drag to pan · scroll to zoom', features: 'Graph labels', roots: 'X₁…: x-intercepts', yint: 'Y: y-intercept', extrema: 'MAX/MIN: extrema', inflect: 'I: inflection' };

  const handlePointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    dragRef.current = { x: event.clientX, y: event.clientY, range };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    const bounds = svgRef.current?.getBoundingClientRect();
    if (!drag || !bounds) return;
    const dx = ((event.clientX - drag.x) / bounds.width) * (drag.range.xmax - drag.range.xmin);
    const dy = ((event.clientY - drag.y) / bounds.height) * (drag.range.ymax - drag.range.ymin);
    onRangeChange({
      xmin: drag.range.xmin - dx,
      xmax: drag.range.xmax - dx,
      ymin: drag.range.ymin + dy,
      ymax: drag.range.ymax + dy,
    });
  };

  const handleWheel = (event: React.WheelEvent<SVGSVGElement>) => {
    event.preventDefault();
    const bounds = svgRef.current?.getBoundingClientRect();
    if (!bounds) return;
    const xFraction = (event.clientX - bounds.left) / bounds.width;
    const yFraction = (event.clientY - bounds.top) / bounds.height;
    const xCenter = range.xmin + xFraction * (range.xmax - range.xmin);
    const yCenter = range.ymax - yFraction * (range.ymax - range.ymin);
    const scale = event.deltaY > 0 ? 1.18 : 0.84;
    const xSpan = (range.xmax - range.xmin) * scale;
    const ySpan = (range.ymax - range.ymin) * scale;
    onRangeChange({ xmin: xCenter - xSpan / 2, xmax: xCenter + xSpan / 2, ymin: yCenter - ySpan / 2, ymax: yCenter + ySpan / 2 });
  };

  const asymptoteLines = [
    ...(originalAsymptotes.vertical === undefined ? [] : [{ axis: 'v' as const, value: originalAsymptotes.vertical, color: '#268b8c', name: 'f' }]),
    ...(originalAsymptotes.horizontal === undefined ? [] : [{ axis: 'h' as const, value: originalAsymptotes.horizontal, color: '#268b8c', name: 'f' }]),
    ...(transformedAsymptotes.vertical === undefined ? [] : [{ axis: 'v' as const, value: transformedAsymptotes.vertical, color: '#bd3c3c', name: 'g' }]),
    ...(transformedAsymptotes.horizontal === undefined ? [] : [{ axis: 'h' as const, value: transformedAsymptotes.horizontal, color: '#bd3c3c', name: 'g' }]),
  ];

  return (
    <section className="graph-panel" aria-label={language === 'zh' ? '函數座標平面' : 'Function coordinate plane'}>
      <div className="graph-toolbar">
        <div className="curve-legend" aria-label="Graph legend">
          <span><i className="legend-line original" />{labels.original}</span>
          <span><i className="legend-line result" />{labels.result}</span>
          {showIntermediate && intermediate.length > 0 && <span><i className="legend-line intermediate" />{labels.intermediate}</span>}
        </div>
        <span className="gesture-hint">{labels.drag}</span>
      </div>
      <svg
        ref={svgRef}
        className="graph-svg"
        viewBox={`0 0 ${VIEWBOX.width} ${VIEWBOX.height}`}
        role="img"
        aria-label={language === 'zh' ? '原始與變換後函數的座標平面' : 'Coordinate plane with original and transformed functions'}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={() => { dragRef.current = null; }}
        onPointerCancel={() => { dragRef.current = null; }}
        onWheel={handleWheel}
      >
        <defs>
          <clipPath id={clipId}><rect x={VIEWBOX.left} y={VIEWBOX.top} width={plotWidth} height={plotHeight} /></clipPath>
        </defs>
        <rect className="plot-background" x={VIEWBOX.left} y={VIEWBOX.top} width={plotWidth} height={plotHeight} rx="4" />
        {xTicks.map((value) => <line key={`xgrid-${value}`} className="grid-line" x1={toX(value)} x2={toX(value)} y1={VIEWBOX.top} y2={VIEWBOX.top + plotHeight} />)}
        {yTicks.map((value) => <line key={`ygrid-${value}`} className="grid-line" y1={toY(value)} y2={toY(value)} x1={VIEWBOX.left} x2={VIEWBOX.left + plotWidth} />)}
        <g clipPath={`url(#${clipId})`}>
          {asymptoteLines.map((line, index) => line.axis === 'v' ? (
            <line key={`asym-v-${index}`} className="asymptote" stroke={line.color} x1={toX(line.value)} x2={toX(line.value)} y1={VIEWBOX.top} y2={VIEWBOX.top + plotHeight} />
          ) : (
            <line key={`asym-h-${index}`} className="asymptote" stroke={line.color} y1={toY(line.value)} y2={toY(line.value)} x1={VIEWBOX.left} x2={VIEWBOX.left + plotWidth} />
          ))}
          {lineReference(steps).map((line, index) => line.direction === 'v' ? (
            <line key={`reflect-v-${index}`} className="reflection-line" x1={toX(line.value)} x2={toX(line.value)} y1={VIEWBOX.top} y2={VIEWBOX.top + plotHeight} />
          ) : (
            <line key={`reflect-h-${index}`} className="reflection-line" y1={toY(line.value)} y2={toY(line.value)} x1={VIEWBOX.left} x2={VIEWBOX.left + plotWidth} />
          ))}
          {showIntermediate && intermediate.map((matrix, index) => (
            <path
              key={`intermediate-${index}`}
              className="curve-intermediate"
              d={pathFor((x) => evaluateAffine(evaluator, matrix, x), range, toX, toY)}
            />
          ))}
          <path className="curve-original" d={pathFor(evaluator, range, toX, toY)} />
          <path className="curve-result" d={pathFor(transformed, range, toX, toY)} />
          {originalMarkers.map((marker) => (
            <g key={`original-${marker.kind}-${marker.label}-${marker.x}`} className={`marker marker-original marker-${marker.kind}`}>
              <circle cx={toX(marker.x)} cy={toY(marker.y)} r="4.2" />
              <text x={toX(marker.x) + 8} y={toY(marker.y) - 8}>{marker.label}</text>
            </g>
          ))}
          {resultMarkers.map((marker) => (
            <g key={`result-${marker.kind}-${marker.label}-${marker.x}`} className={`marker marker-result marker-${marker.kind}`}>
              <circle cx={toX(marker.x)} cy={toY(marker.y)} r="4.6" />
              <text x={toX(marker.x) + 8} y={toY(marker.y) - 8}>{marker.label}</text>
            </g>
          ))}
        </g>
        {range.xmin < 0 && range.xmax > 0 && <line className="axis-line" x1={toX(0)} x2={toX(0)} y1={VIEWBOX.top} y2={VIEWBOX.top + plotHeight} />}
        {range.ymin < 0 && range.ymax > 0 && <line className="axis-line" x1={VIEWBOX.left} x2={VIEWBOX.left + plotWidth} y1={toY(0)} y2={toY(0)} />}
        {xTicks.map((value) => value !== 0 && <text className="tick-label" key={`xlabel-${value}`} x={toX(value)} y={Math.min(VIEWBOX.height - 14, toY(0) + 18)} textAnchor="middle">{tickText(value)}</text>)}
        {yTicks.map((value) => value !== 0 && <text className="tick-label" key={`ylabel-${value}`} x={Math.max(30, toX(0) - 10)} y={toY(value) + 4} textAnchor="end">{tickText(value)}</text>)}
        {range.xmin < 0 && range.xmax > 0 && range.ymin < 0 && range.ymax > 0 && <text className="origin-label" x={toX(0) + 8} y={toY(0) + 17}>O</text>}
        <text className="axis-name" x={VIEWBOX.width - 14} y={Math.min(VIEWBOX.height - 14, toY(0) - 10)} textAnchor="end">x</text>
        <text className="axis-name" x={Math.max(22, toX(0) + 12)} y={VIEWBOX.top + 14}>y</text>
        {asymptoteLines.map((line, index) => line.axis === 'v' ? (
          <text key={`asym-label-v-${index}`} className="asymptote-label" fill={line.color} x={toX(line.value) + 5} y={VIEWBOX.top + 18}>{`${line.name}: x=${tickText(line.value)}`}</text>
        ) : (
          <text key={`asym-label-h-${index}`} className="asymptote-label" fill={line.color} x={VIEWBOX.left + 8} y={toY(line.value) - 7}>{`${line.name}: y=${tickText(line.value)}`}</text>
        ))}
        {lineReference(steps).map((line, index) => line.direction === 'v' ? (
          <text key={`reflect-label-v-${index}`} className="reflection-label" x={toX(line.value) + 5} y={VIEWBOX.top + 38}>{`x=${tickText(line.value)}`}</text>
        ) : (
          <text key={`reflect-label-h-${index}`} className="reflection-label" x={VIEWBOX.left + 8} y={toY(line.value) - 20}>{`y=${tickText(line.value)}`}</text>
        ))}
      </svg>
      <div className="feature-key">
        <strong>{labels.features}</strong>
        <span>{labels.roots}</span><span>{labels.yint}</span><span>{labels.extrema}</span><span>{labels.inflect}</span>
      </div>
    </section>
  );
}
