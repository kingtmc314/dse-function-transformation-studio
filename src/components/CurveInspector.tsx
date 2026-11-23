import { Formula } from './Formula';
import { numberToLatex } from '../lib/transforms';
import { tangentAt, type Marker } from '../lib/plotting';
import type { GraphAffine } from '../types';

interface Props {
  evaluator: (x: number) => number;
  transformed: (x: number) => number;
  affine: GraphAffine;
  probeX: number;
  setProbeX: (x: number) => void;
  showProbe: boolean;
  setShowProbe: (show: boolean) => void;
  showTangent: boolean;
  setShowTangent: (show: boolean) => void;
  markers: Marker[];
  language: 'zh' | 'en';
  moving: boolean;
}

export function CurveInspector({ evaluator, transformed, affine, probeX, setProbeX, showProbe, setShowProbe, showTangent, setShowTangent, markers, language, moving }: Props) {
  const t = (zh: string, en: string) => language === 'zh' ? zh : en;
  const y = evaluator(probeX);
  const xResult = affine.ax * probeX + affine.bx;
  const yResult = affine.ay * y + affine.by;
  const tangent = tangentAt(transformed, xResult);
  const h = Math.max(1, Math.abs(xResult)) * 1e-4;
  const ym = transformed(xResult - h);
  const yc = transformed(xResult);
  const yp = transformed(xResult + h);
  const second = (yp - 2 * yc + ym) / (h * h);
  const finite = [ym, yc, yp].every(Number.isFinite);
  const curvatureNoise = 1e-5 * Math.max(1, Math.abs(yc));
  const shape = !finite || !tangent ? t('此點無法可靠判定', 'Not reliably determined here') : Math.abs(second) < curvatureNoise ? t('此點曲率接近零', 'Curvature near zero here') : second > 0 ? t('此點附近凹向上', 'Locally concave up') : t('此點附近凹向下', 'Locally concave down');

  return <details className="curve-inspector">
    <summary>{t('核對座標、切線及曲線特徵', 'Inspect coordinates, tangent and curve features')}</summary>
    <p>{t('精確變換關係與數值取樣分開列出。以下是此視窗內偵測到的特徵，不是任意函數的完整解析證明。', 'Exact transformation relations are shown separately from numerical sampling. Detected features refer to this viewport, not a complete symbolic proof for every function.')}</p>
    <div className="probe-controls">
      <label>{t('原圖上的 x', 'Original x')}<input type="number" step="any" value={probeX} onChange={(event) => { const value = Number(event.target.value); if (Number.isFinite(value)) setProbeX(value); }} /></label>
      <label><input type="checkbox" checked={showProbe} onChange={(event) => setShowProbe(event.target.checked)} />{t('標示對應點 P、P′', 'Show corresponding P, P′')}</label>
      <label><input type="checkbox" checked={showTangent} onChange={(event) => setShowTangent(event.target.checked)} />{t('顯示結果切線', 'Show result tangent')}</label>
    </div>
    <div className="coordinate-proof"><Formula latex={`(x,y)\\mapsto\\left(${numberToLatex(affine.ax)}x${affine.bx < 0 ? '' : '+'}${numberToLatex(affine.bx)},\\;${numberToLatex(affine.ay)}y${affine.by < 0 ? '' : '+'}${numberToLatex(affine.by)}\\right)`} block /></div>
    {Number.isFinite(y) && Number.isFinite(yResult) ? <>
      <div className="coordinate-proof"><Formula latex={`P\\approx\\left(${numberToLatex(probeX)},${numberToLatex(y)}\\right)\\quad\\longrightarrow\\quad P'\\approx\\left(${numberToLatex(xResult)},${numberToLatex(yResult)}\\right)`} block /></div>
      {moving && <p>{t('上式為目前步驟完成後的座標；移動中的點並非函數截距或極值。', 'These coordinates apply when the current step completes; moving points are not intercepts or extrema.')}</p>}
      {!moving && <><p>{t('結果在對應點的數值檢查：', 'Numerical check at the corresponding result point: ')}{shape} · {tangent ? t('左右差商一致（數值可微）', 'one-sided slopes agree numerically') : t('沒有可靠的有限切線；可能不可微或位於定義域邊界', 'no reliable finite tangent; possibly non-differentiable or at a domain boundary')}</p>
        {tangent && <div className="coordinate-proof"><Formula latex={`y\\approx ${numberToLatex(tangent.slope)}x${tangent.intercept < 0 ? '' : '+'}${numberToLatex(tangent.intercept)}`} block /></div>}
      </>}
    </> : <p className="input-error">{t('此 x 不在原函數的實數定義域，或數值超出可計算範圍；不會繪製假點。', 'This x is outside the real domain or numerical range; no artificial point is plotted.')}</p>}
    <div className="feature-table-wrap"><table className="feature-table"><thead><tr><th>{t('標記', 'Label')}</th><th>x ≈</th><th>y ≈</th></tr></thead><tbody>{markers.map((marker) => <tr key={`${marker.label}-${marker.x}-${marker.kind}`}><td>{marker.label}</td><td>{Number(marker.x.toPrecision(7))}</td><td>{Number(marker.y.toPrecision(7))}</td></tr>)}</tbody></table></div>
    {markers.length === 0 && <p>{t('此視窗未偵測到可可靠標示的特徵；這不代表特徵不存在。', 'No reliably labelled features were detected here; this does not prove their absence.')}</p>}
    <p>{t('間斷處不連線，偵測到的缺點以空心圈標示；有限取樣不能證明全域連續或可微。極高頻、極窄區間及非標準函數可能需要放大或解析檢查。', 'Curves are not joined across detected discontinuities; detected holes are hollow circles. Finite sampling cannot prove global continuity or differentiability. High-frequency, narrow-domain or unusual functions may need zooming or symbolic checks.')}</p>
  </details>;
}
