import type { GraphRange } from '../types';

export const GRAPH_VIEW = { width: 900, height: 600, left: 64, right: 24, top: 28, bottom: 56 };

export function graphGeometry(range: GraphRange) {
  const xSpan = range.xmax - range.xmin;
  const ySpan = range.ymax - range.ymin;
  const availableWidth = GRAPH_VIEW.width - GRAPH_VIEW.left - GRAPH_VIEW.right;
  const availableHeight = GRAPH_VIEW.height - GRAPH_VIEW.top - GRAPH_VIEW.bottom;
  const scale = Math.min(availableWidth / xSpan, availableHeight / ySpan);
  const width = xSpan * scale;
  const height = ySpan * scale;
  const left = GRAPH_VIEW.left + (availableWidth - width) / 2;
  const top = GRAPH_VIEW.top + (availableHeight - height) / 2;
  return {
    left, top, width, height, scale,
    toX: (x: number) => left + (x - range.xmin) * scale,
    toY: (y: number) => top + (range.ymax - y) * scale,
    fromX: (x: number) => range.xmin + (x - left) / scale,
    fromY: (y: number) => range.ymax - (y - top) / scale,
  };
}

export function constrainRange(range: GraphRange): GraphRange {
  if (!Object.values(range).every(Number.isFinite)) return { xmin: -8, xmax: 8, ymin: -6, ymax: 6 };
  const centerX = Math.max(-1e10, Math.min(1e10, (range.xmin + range.xmax) / 2));
  const centerY = Math.max(-1e10, Math.min(1e10, (range.ymin + range.ymax) / 2));
  const halfX = Math.min(1e8, Math.max(1e-5, (range.xmax - range.xmin) / 2));
  const halfY = Math.min(1e8, Math.max(1e-5, (range.ymax - range.ymin) / 2));
  return { xmin: centerX - halfX, xmax: centerX + halfX, ymin: centerY - halfY, ymax: centerY + halfY };
}

export function svgPointer(svg: SVGSVGElement, clientX: number, clientY: number) {
  const matrix = svg.getScreenCTM();
  if (!matrix) return undefined;
  return new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
}
