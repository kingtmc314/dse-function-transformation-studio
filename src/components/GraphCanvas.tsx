import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { AnimationFrame, Asymptotes, GraphAffine, GraphRange, TransformStep } from '../types';
import { composeSteps, evaluateAffine, IDENTITY_AFFINE, interpolateAffine, transformAsymptotes } from '../lib/transforms';
import { analyseCurve, sampleCurve, tangentAt, type Marker, type Point } from '../lib/plotting';
import { constrainRange, GRAPH_VIEW, graphGeometry, svgPointer } from '../lib/graphGeometry';
import { CurveInspector } from './CurveInspector';

interface GraphCanvasProps {
  evaluator: (x: number) => number;
  steps: TransformStep[];
  range: GraphRange;
  onRangeChange: (next: GraphRange) => void;
  showIntermediate: boolean;
  originalAsymptotes: Asymptotes;
  language: 'zh' | 'en';
  animation?: AnimationFrame;
}

function ticks(min: number, max: number, step: number): number[] {
  const first = Math.ceil(min / step) * step;
  const values: number[] = [];
  for (let index = 0; index < 100; index += 1) {
    const value = first + step * index;
    if (value > max + step * 1e-6) break;
    values.push(Number(value.toPrecision(12)));
  }
  return values;
}

function gridStep(span: number): number {
  const target = span / 8;
  const exponent = Math.floor(Math.log10(target));
  const fraction = target / 10 ** exponent;
  return (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * 10 ** exponent;
}

const num = (x: number) => Number(x.toPrecision(7)).toString();
const unique = (values: Array<number | undefined>) => [...new Set(values.filter((value): value is number => value !== undefined && Number.isFinite(value)))];
const verticals = (a: Asymptotes) => unique([a.vertical, ...(a.verticals ?? [])]);
const horizontals = (a: Asymptotes) => unique([a.horizontal, ...(a.horizontals ?? [])]);
const breaksFor = (a: Asymptotes) => unique([...verticals(a), ...(a.holes?.map((p) => p.x) ?? [])]);

function pathFrom(segments: Point[][], geometry: ReturnType<typeof graphGeometry>, matrix: GraphAffine = IDENTITY_AFFINE) {
  return segments.map((segment) => {
    let drawing = false;
    return segment.map((point) => {
      const x = geometry.toX(matrix.ax * point.x + matrix.bx);
      const y = geometry.toY(matrix.ay * point.y + matrix.by);
      if (!Number.isFinite(x) || !Number.isFinite(y)) { drawing = false; return ''; }
      const command = `${drawing ? 'L' : 'M'}${x.toFixed(3)},${y.toFixed(3)}`;
      drawing = true;
      return command;
    }).join(' ');
  }).join(' ');
}

function reflectionLines(steps: TransformStep[]) {
  return steps.flatMap<{ axis: 'v' | 'h'; value: number }>((step) => step.kind === 'reflect-vertical' ? [{ axis: 'v', value: step.c ?? 0 }] : step.kind === 'reflect-horizontal' ? [{ axis: 'h', value: step.c ?? 0 }] : []);
}

function GraphCanvasComponent({ evaluator, steps, range, onRangeChange, showIntermediate, originalAsymptotes, language, animation }: GraphCanvasProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragRef = useRef<{ x: number; y: number; range: GraphRange } | null>(null);
  const clipId = useId().replace(/:/g, '');
  const [probeX, setProbeX] = useState(1);
  const [showProbe, setShowProbe] = useState(false);
  const [showTangent, setShowTangent] = useState(false);
  const t = (zh: string, en: string) => language === 'zh' ? zh : en;
  const geometry = useMemo(() => graphGeometry(range), [range]);
  const { left, top, width, height, toX, toY } = geometry;
  const finalAffine = useMemo(() => composeSteps(steps), [steps]);
  const endpoint = animation?.to ?? finalAffine;
  const { ax, bx, ay, by } = endpoint;
  const activeAffine = useMemo(() => ({ ax, bx, ay, by }), [ax, bx, ay, by]);
  const transformed = useMemo(() => (x: number) => evaluateAffine(evaluator, activeAffine, x), [evaluator, activeAffine]);
  const moving = !!animation && animation.progress > 0 && animation.progress < 1;
  const visibleAffine = animation ? interpolateAffine(animation.from, animation.to, animation.progress) : activeAffine;
  const originalBreaks = useMemo(() => breaksFor(originalAsymptotes), [originalAsymptotes]);
  const resultAsymptotes = useMemo(() => transformAsymptotes(originalAsymptotes, activeAffine), [originalAsymptotes, activeAffine]);
  const resultBreaks = useMemo(() => breaksFor(resultAsymptotes), [resultAsymptotes]);
  const originalSegments = useMemo(() => sampleCurve(evaluator, range, { pixelWidth: width, pixelHeight: height, breaks: originalBreaks }), [evaluator, range, width, height, originalBreaks]);
  const resultSegments = useMemo(() => sampleCurve(transformed, range, { pixelWidth: width, pixelHeight: height, breaks: resultBreaks }), [transformed, range, width, height, resultBreaks]);
  const originalMarkers = useMemo(() => analyseCurve(evaluator, range, 'f', { breaks: originalBreaks }), [evaluator, range, originalBreaks]);
  const resultMarkers = useMemo(() => analyseCurve(transformed, range, animation ? `g${animation.stage}` : 'g', { breaks: resultBreaks }), [transformed, range, animation?.stage, resultBreaks]);

  // Sample original points once per stage. Reflection motion never evaluates f((x-b)/0).
  const from = animation?.from ?? IDENTITY_AFFINE;
  const to = animation?.to ?? IDENTITY_AFFINE;
  const animationSegments = useMemo(() => {
    if (!animation) return [];
    const xs = [range.xmin, range.xmax];
    const ys = [range.ymin, range.ymax];
    for (const matrix of [from, to]) {
      if (matrix.ax !== 0) xs.push((range.xmin - matrix.bx) / matrix.ax, (range.xmax - matrix.bx) / matrix.ax);
      if (matrix.ay !== 0) ys.push((range.ymin - matrix.by) / matrix.ay, (range.ymax - matrix.by) / matrix.ay);
    }
    const xspan = Math.max(...xs) - Math.min(...xs);
    const yspan = Math.max(...ys) - Math.min(...ys);
    const sourceRange = { xmin: Math.min(...xs) - xspan * .1, xmax: Math.max(...xs) + xspan * .1, ymin: Math.min(...ys) - yspan * .1, ymax: Math.max(...ys) + yspan * .1 };
    return sampleCurve(evaluator, sourceRange, { pixelWidth: 1500, pixelHeight: 1000, breaks: originalBreaks });
  }, [evaluator, range, originalBreaks, !!animation, from.ax, from.bx, from.ay, from.by, to.ax, to.bx, to.ay, to.by]);

  const completed = animation ? Math.max(0, animation.stage - (moving ? 1 : 0)) : steps.length;
  const intermediatePaths = useMemo(() => showIntermediate ? steps.slice(0, Math.min(steps.length - 1, completed)).map((_, index) => {
    const matrix = composeSteps(steps.slice(0, index + 1));
    const stageBreaks = breaksFor(transformAsymptotes(originalAsymptotes, matrix));
    const segments = sampleCurve((x) => evaluateAffine(evaluator, matrix, x), range, { pixelWidth: width, pixelHeight: height, breaks: stageBreaks });
    return pathFrom(segments, geometry);
  }) : [], [showIntermediate, steps, completed, originalAsymptotes, evaluator, range, geometry, width, height]);

  // Non-passive wheel listener: React's delegated wheel listener cannot always prevent page scrolling.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return undefined;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const point = svgPointer(svg, event.clientX, event.clientY);
      if (!point) return;
      const centerX = geometry.fromX(point.x);
      const centerY = geometry.fromY(point.y);
      const scale = event.deltaY > 0 ? 1.18 : .84;
      onRangeChange(constrainRange({ xmin: centerX + (range.xmin - centerX) * scale, xmax: centerX + (range.xmax - centerX) * scale, ymin: centerY + (range.ymin - centerY) * scale, ymax: centerY + (range.ymax - centerY) * scale }));
    };
    svg.addEventListener('wheel', handleWheel, { passive: false });
    return () => svg.removeEventListener('wheel', handleWheel);
  }, [range, geometry, onRangeChange]);

  const handlePointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    const point = svgPointer(event.currentTarget, event.clientX, event.clientY);
    if (!point) return;
    dragRef.current = { x: point.x, y: point.y, range };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const handlePointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    const point = svgPointer(event.currentTarget, event.clientX, event.clientY);
    if (!drag || !point) return;
    const dragGeometry = graphGeometry(drag.range);
    const dx = (point.x - drag.x) / dragGeometry.scale;
    const dy = (point.y - drag.y) / dragGeometry.scale;
    onRangeChange(constrainRange({ xmin: drag.range.xmin - dx, xmax: drag.range.xmax - dx, ymin: drag.range.ymin + dy, ymax: drag.range.ymax + dy }));
  };

  const step = gridStep(Math.min(range.xmax - range.xmin, range.ymax - range.ymin));
  const xTicks = ticks(range.xmin, range.xmax, step);
  const yTicks = ticks(range.ymin, range.ymax, step);
  const axisX = Math.max(left, Math.min(left + width, toX(0)));
  const axisY = Math.max(top, Math.min(top + height, toY(0)));
  const lines = [
    ...verticals(originalAsymptotes).map((value) => ({ axis: 'v' as const, value, color: '#247d82', name: 'f' })),
    ...horizontals(originalAsymptotes).map((value) => ({ axis: 'h' as const, value, color: '#247d82', name: 'f' })),
    ...(!moving ? verticals(resultAsymptotes).map((value) => ({ axis: 'v' as const, value, color: '#b43a3a', name: animation ? `g${animation.stage}` : 'g' })) : []),
    ...(!moving ? horizontals(resultAsymptotes).map((value) => ({ axis: 'h' as const, value, color: '#b43a3a', name: animation ? `g${animation.stage}` : 'g' })) : []),
  ];
  const obliques = [{ data: originalAsymptotes, color: '#247d82', name: 'f' }, ...(!moving ? [{ data: resultAsymptotes, color: '#b43a3a', name: 'g' }] : [])].flatMap(({ data, color, name }) => (data.obliques ?? []).map((line) => ({ ...line, color, name })));
  const holes = [{ data: originalAsymptotes, color: '#247d82' }, ...(!moving ? [{ data: resultAsymptotes, color: '#b43a3a' }] : [])].flatMap(({ data, color }) => (data.holes ?? []).map((point) => ({ ...point, color })));
  const mirrors = reflectionLines(animation && animation.stage > 0 ? steps.slice(animation.stage - 1, animation.stage) : steps);
  const probeY = evaluator(probeX);
  const probeResult = { x: visibleAffine.ax * probeX + visibleAffine.bx, y: visibleAffine.ay * probeY + visibleAffine.by };
  const tangent = showTangent && !moving ? tangentAt(transformed, activeAffine.ax * probeX + activeAffine.bx) : undefined;
  const fitFeatures = () => {
    const spanY = range.ymax - range.ymin;
    const extended = { ...range, ymin: range.ymin - 20 * spanY, ymax: range.ymax + 20 * spanY };
    const features = [
      ...analyseCurve(evaluator, extended, 'f', { breaks: originalBreaks, maxPoints: 16384 }),
      ...analyseCurve(transformed, extended, 'g', { breaks: resultBreaks, maxPoints: 16384 }),
      ...(originalAsymptotes.holes ?? []), ...(resultAsymptotes.holes ?? []),
    ];
    const landmarks = features.filter((point) => !('kind' in point) || point.kind !== 'yint');
    const ys = (landmarks.length > 0 ? landmarks : features).map((point) => point.y).filter(Number.isFinite);
    if (ys.length === 0) { onRangeChange(constrainRange(extended)); return; }
    const min = Math.min(-1, ...ys);
    const max = Math.max(1, ...ys);
    const margin = Math.max(1, (max - min) * .2);
    onRangeChange(constrainRange({ ...range, ymin: min - margin, ymax: max + margin }));
  };
  const markerElements = (markers: Marker[], original: boolean) => {
    const groups: Array<{ marker: Marker; labels: string[] }> = [];
    for (const marker of markers) {
      const group = groups.find((item) => Math.abs(item.marker.x - marker.x) < (range.xmax - range.xmin) * 1e-7 && Math.abs(item.marker.y - marker.y) < (range.ymax - range.ymin) * 1e-7);
      if (group) group.labels.push(marker.label);
      else groups.push({ marker, labels: [marker.label] });
    }
    return groups.map(({ marker, labels }) => <g key={`${original}-${marker.kind}-${marker.label}-${marker.x}`} className={`marker marker-${original ? 'original' : 'result'} marker-${marker.kind}`}><circle cx={toX(marker.x)} cy={toY(marker.y)} r="4.3" /><text x={toX(marker.x) + 8} y={toY(marker.y) + (original ? -8 : 19)}>{labels.join(' / ')}</text></g>);
  };

  return <section className="graph-panel" aria-label={t('函數座標平面', 'Function coordinate plane')}>
    <div className="graph-toolbar"><div className="curve-legend"><span><i className="legend-line original" />{t('原始 f(x)', 'Original f(x)')}</span><span><i className="legend-line result" />{animation ? `${t('目前步驟', 'Current stage ')} g${animation.stage}` : t('變換後 g(x)', 'Result g(x)')}</span>{intermediatePaths.length > 0 && <span><i className="legend-line intermediate" />{t('已完成中間階段', 'Completed intermediate stages')}</span>}</div><div className="graph-view-actions"><button onClick={fitFeatures} disabled={moving} title={t('保持水平範圍；調整垂直範圍以包含偵測到的兩圖重點', 'Keep the x-window; fit the y-window to detected features of both graphs')}>{t('調整至圖像重點', 'Fit key features')}</button><span className="gesture-hint">{t('兩軸等比例 · 拖曳 / 滾輪', 'Equal units · drag / scroll')}</span></div></div>
    <svg ref={svgRef} className="graph-svg" viewBox={`0 0 ${GRAPH_VIEW.width} ${GRAPH_VIEW.height}`} role="img" aria-label={t('等比例座標平面，顯示原始及變換曲線', 'Equal-scale coordinate plane showing original and transformed curves')} onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={() => { dragRef.current = null; }} onPointerCancel={() => { dragRef.current = null; }}>
      <defs><clipPath id={clipId}><rect x={left} y={top} width={width} height={height} /></clipPath></defs>
      <rect className="plot-background" x={left} y={top} width={width} height={height} />
      {xTicks.map((x) => <line key={`xgrid-${x}`} className="grid-line" x1={toX(x)} x2={toX(x)} y1={top} y2={top + height} />)}
      {yTicks.map((y) => <line key={`ygrid-${y}`} className="grid-line" x1={left} x2={left + width} y1={toY(y)} y2={toY(y)} />)}
      <g clipPath={`url(#${clipId})`}>
        {lines.map((line, i) => line.axis === 'v' ? <line key={`asym-${i}`} className="asymptote" stroke={line.color} x1={toX(line.value)} x2={toX(line.value)} y1={top} y2={top + height} /> : <line key={`asym-${i}`} className="asymptote" stroke={line.color} x1={left} x2={left + width} y1={toY(line.value)} y2={toY(line.value)} />)}
        {obliques.map((line, i) => <line key={`oblique-${i}`} className="asymptote" stroke={line.color} x1={left} x2={left + width} y1={toY(line.slope * range.xmin + line.intercept)} y2={toY(line.slope * range.xmax + line.intercept)} />)}
        {mirrors.map((line, i) => line.axis === 'v' ? <line key={`mirror-${i}`} className="reflection-line" x1={toX(line.value)} x2={toX(line.value)} y1={top} y2={top + height} /> : <line key={`mirror-${i}`} className="reflection-line" x1={left} x2={left + width} y1={toY(line.value)} y2={toY(line.value)} />)}
        {intermediatePaths.map((path, i) => <path key={`intermediate-${i}`} className="curve-intermediate" d={path} />)}
        <path className="curve-original" d={pathFrom(originalSegments, geometry)} />
        <path className="curve-result" d={moving ? pathFrom(animationSegments, geometry, visibleAffine) : pathFrom(resultSegments, geometry)} />
        {tangent && <line className="tangent-line" x1={left} x2={left + width} y1={toY(tangent.slope * range.xmin + tangent.intercept)} y2={toY(tangent.slope * range.xmax + tangent.intercept)} />}
        {markerElements(originalMarkers, true)}
        {!moving && markerElements(resultMarkers, false)}
        {holes.map((point, i) => <circle key={`hole-${i}`} className="hole-marker" cx={toX(point.x)} cy={toY(point.y)} r="5" stroke={point.color} />)}
        {showProbe && Number.isFinite(probeY) && Number.isFinite(probeResult.y) && <><line className="point-correspondence" x1={toX(probeX)} y1={toY(probeY)} x2={toX(probeResult.x)} y2={toY(probeResult.y)} /><g className="marker marker-original"><circle cx={toX(probeX)} cy={toY(probeY)} r="5" /><text x={toX(probeX) + 8} y={toY(probeY) + 18}>P</text></g><g className="marker marker-result"><circle cx={toX(probeResult.x)} cy={toY(probeResult.y)} r="5" /><text x={toX(probeResult.x) + 8} y={toY(probeResult.y) + 18}>P′</text></g></>}
        {lines.map((line, i) => line.axis === 'v' ? <text key={`asym-label-${i}`} className="asymptote-label" fill={line.color} x={toX(line.value) + 5} y={top + 16 + (line.name === 'f' ? 0 : 13)}>{`${line.name}: x=${num(line.value)}`}</text> : <text key={`asym-label-${i}`} className="asymptote-label" fill={line.color} x={left + 8} y={toY(line.value) - 7}>{`${line.name}: y=${num(line.value)}`}</text>)}
        {obliques.map((line, i) => <text key={`oblique-label-${i}`} className="asymptote-label" fill={line.color} x={left + 8} y={top + 48 + i * 13}>{`${line.name}: y=${num(line.slope)}x${line.intercept < 0 ? '' : '+'}${num(line.intercept)}`}</text>)}
        {mirrors.map((line, i) => <text key={`mirror-label-${i}`} className="reflection-label" x={line.axis === 'v' ? toX(line.value) + 6 : left + 8} y={line.axis === 'v' ? top + 42 : toY(line.value) - 18}>{`${line.axis === 'v' ? 'x' : 'y'}=${num(line.value)}`}</text>)}
      </g>
      {range.xmin <= 0 && range.xmax >= 0 && <line className="axis-line" x1={toX(0)} x2={toX(0)} y1={top} y2={top + height} />}
      {range.ymin <= 0 && range.ymax >= 0 && <line className="axis-line" x1={left} x2={left + width} y1={toY(0)} y2={toY(0)} />}
      {xTicks.map((x) => x !== 0 && <text key={`xlabel-${x}`} className="tick-label" x={toX(x)} y={Math.min(top + height + 20, axisY + 18)} textAnchor="middle">{num(x)}</text>)}
      {yTicks.map((y) => y !== 0 && <text key={`ylabel-${y}`} className="tick-label" x={axisX - 9} y={toY(y) + 4} textAnchor="end">{num(y)}</text>)}
      {range.xmin <= 0 && range.xmax >= 0 && range.ymin <= 0 && range.ymax >= 0 && <text className="origin-label" x={toX(0) + 8} y={toY(0) + 17}>O</text>}
      <text className="axis-name" x={left + width + 10} y={axisY - 10}>x</text><text className="axis-name" x={axisX + 12} y={top + 15}>y</text>
    </svg>
    {originalSegments.length === 0 && <p className="graph-domain-note">{t('此視窗內未取樣到原函數的實數圖像；請檢查輸入、定義域或調整視窗。', 'No real original curve was sampled in this viewport; check the input, domain or view.')}</p>}
    {resultSegments.length > 0 && !resultSegments.some((segment) => segment.some((point) => point.y >= range.ymin && point.y <= range.ymax)) && <p className="graph-domain-note">{t('結果圖像在目前垂直視窗外；請縮小或按「調整至圖像重點」。圖像被裁切不代表函數沒有圖像。', 'The result is outside this y-window. Zoom out or fit key features; clipping does not mean the function has no graph.')}</p>}
    <div className="feature-key"><strong>{t('數值標記', 'Numerical labels')}</strong><span>X：{t('x 截距', 'x-intercept')}</span><span>Y：{t('y 截距', 'y-intercept')}</span><span>MAX/MIN：{t('極值', 'extrema')}</span><span>I：{t('拐點', 'inflection')}</span><span>C：{t('角點', 'corner')}</span><span>{t('x、y 每一單位同長', 'One unit has the same length on x and y')}</span></div>
    <CurveInspector evaluator={evaluator} transformed={transformed} affine={activeAffine} probeX={probeX} setProbeX={setProbeX} showProbe={showProbe} setShowProbe={setShowProbe} showTangent={showTangent} setShowTangent={setShowTangent} markers={[...originalMarkers, ...(!moving ? resultMarkers : [])]} language={language} moving={moving} />
  </section>;
}

export const GraphCanvas = memo(GraphCanvasComponent);
