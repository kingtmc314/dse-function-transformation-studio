import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Formula } from './Formula';
import { affineFormula, animationFrameAt } from '../lib/transforms';
import type { AnimationFrame, TransformStep } from '../types';

export function useTransformationPlayback(steps: TransformStep[], resetKey: string) {
  const [position, setPosition] = useState(steps.length);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [reducedMotion, setReducedMotion] = useState(false);
  const positionRef = useRef(position);
  positionRef.current = position;

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    setPlaying(false);
    setPosition(steps.length);
  }, [steps, resetKey]);

  useEffect(() => {
    if (!playing || steps.length === 0) return undefined;
    let frame = 0;
    let previous: number | undefined;
    let elapsed = 0;
    const tick = (now: number) => {
      // A background tab must not skip a whole sequence on return.
      const delta = previous === undefined ? 0 : Math.min(80, now - previous);
      previous = now;
      elapsed += delta;
      if (!reducedMotion || elapsed >= 1800 / speed) {
        const next = Math.min(steps.length, positionRef.current + (reducedMotion ? 1 : delta * speed / 1800));
        positionRef.current = next;
        setPosition(next);
        if (next >= steps.length) {
          setPlaying(false);
          return;
        }
        if (reducedMotion) elapsed = 0;
      }
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [playing, steps.length, speed, reducedMotion]);

  const seek = useCallback((stage: number) => {
    setPlaying(false);
    setPosition(Math.min(steps.length, Math.max(0, stage)));
  }, [steps.length]);
  const toggle = () => {
    if (!playing && position >= steps.length) setPosition(0);
    setPlaying((current) => !current);
  };
  const restart = useCallback(() => {
    setPosition(0);
    setPlaying(steps.length > 0);
  }, [steps.length]);
  const boundedPosition = Math.min(position, steps.length);
  const frame = useMemo(() => animationFrameAt(steps, boundedPosition), [steps, boundedPosition]);
  return { position: boundedPosition, playing, speed, reducedMotion, frame, seek, toggle, restart, setSpeed };
}

interface Props {
  steps: TransformStep[];
  language: 'zh' | 'en';
  position: number;
  playing: boolean;
  speed: number;
  reducedMotion: boolean;
  frame: AnimationFrame;
  seek: (stage: number) => void;
  toggle: () => void;
  restart: () => void;
  setSpeed: (speed: number) => void;
}

export function AnimationControls({ steps, language, position, playing, speed, reducedMotion, frame, seek, toggle, restart, setSpeed }: Props) {
  const t = (zh: string, en: string) => language === 'zh' ? zh : en;
  const moving = frame.progress > 0 && frame.progress < 1;
  return <section className="animation-panel" aria-label={t('混合變換動畫控制', 'Mixed transformation playback')}>
    <div className="card-heading"><span>{t('逐步動畫', 'Step-by-step animation')}</span><p>{t('紅線跟隨每一步；公式顯示該步完成後的結果', 'The red curve follows each step; formula shows its endpoint')}</p></div>
    <div className="playback-buttons">
      <button className="play-button" onClick={toggle} disabled={steps.length === 0}>{playing ? t('暫停', 'Pause') : t('播放', 'Play')}</button>
      <button onClick={restart} disabled={steps.length === 0}>{t('重播', 'Replay')}</button>
      <button onClick={() => seek(Math.max(0, Math.ceil(position) - 1))} disabled={position <= 0}>{t('上一步', 'Previous')}</button>
      <button onClick={() => seek(Math.min(steps.length, Math.floor(position) + 1))} disabled={position >= steps.length}>{t('下一步', 'Next')}</button>
      <button onClick={() => seek(steps.length)} disabled={position >= steps.length}>{t('最終結果', 'Final result')}</button>
      <label>{t('速度', 'Speed')}<select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}><option value="0.5">0.5×</option><option value="1">1×</option><option value="2">2×</option></select></label>
    </div>
    <label className="playback-progress"><span>{t('進度', 'Progress')} {Math.floor(position)} / {steps.length}</span><input type="range" min="0" max={steps.length || 1} step={reducedMotion ? 1 : 0.01} value={position} disabled={steps.length === 0} onChange={(event) => seek(Number(event.target.value))} aria-label={t('動畫進度', 'Animation progress')} /></label>
    <div className="playback-stage" aria-live={playing ? 'off' : 'polite'}>
      <strong>{frame.stage === 0 ? t('起點：原始圖像', 'Start: original graph') : `${t('第', 'Stage ')}${frame.stage}${t('步', '')}${moving ? t('（點正在移動）', ' (points moving)') : t('（已完成）', ' (complete)')}`}</strong>
      <Formula latex={frame.stage === 0 ? 'g_0(x)=f(x)' : `g_{${frame.stage}}(x)=${affineFormula('f', frame.to)}`} block />
    </div>
    <p className="playback-note">{t('動畫表示每個原始點的移動路徑，不是中途的新函數。反射中段可暫時重合成直線；步驟完成時才套用該步函數。', 'Animation illustrates the motion of original points, not a new function at every instant. A reflection may temporarily collapse onto a line; the stage formula applies at its endpoint.')}</p>
    {reducedMotion && <p className="playback-note">{t('已配合系統「減少動態效果」：播放只切換完整步驟。', 'Reduced motion is enabled: playback switches between completed stages.')}</p>}
  </section>;
}
