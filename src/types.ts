export type TransformKind =
  | 'translate'
  | 'scale-x'
  | 'scale-y'
  | 'reflect-x'
  | 'reflect-y'
  | 'reflect-vertical'
  | 'reflect-horizontal';

export interface TransformStep {
  id: string;
  kind: TransformKind;
  dx?: number;
  dy?: number;
  factor?: number;
  c?: number;
}

export interface GraphRange {
  xmin: number;
  xmax: number;
  ymin: number;
  ymax: number;
}

export interface GraphAffine {
  ax: number;
  bx: number;
  ay: number;
  by: number;
}

export interface Asymptotes {
  vertical?: number;
  horizontal?: number;
}
