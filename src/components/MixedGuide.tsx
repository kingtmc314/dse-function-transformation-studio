import { useId, useMemo, useState } from 'react';
import type { TransformStep } from '../types';
import type { ConstantValues, MathOptions } from '../lib/math';
import { affineFormula, composeSteps, numberToLatex } from '../lib/transforms';
import {
  analyzeTarget, coordinateMapLatex, explainStep, localizeTargetMessage,
} from '../lib/decomposition';
import { Formula } from './Formula';
import './mixed-guide.css';

export interface MixedGuideProps {
  steps: TransformStep[];
  language: 'zh' | 'en';
  constants: ConstantValues;
  mathOptions?: MathOptions;
  /** Replace the whole mixed list; the component never mutates the supplied list. */
  onApply: (steps: TransformStep[]) => void;
  /** Number of executed steps: 0 is the original graph, N is the final graph. */
  activeStage?: number;
  onStageSelect?: (stage: number) => void;
}

function copySteps(steps: TransformStep[]): TransformStep[] {
  return steps.map((step) => ({ ...step }));
}

// Ignore ids so a parent may regenerate them when installing a replacement list.
function stepFingerprint(steps: TransformStep[]): string {
  return JSON.stringify(steps.map(({ kind, dx, dy, factor, c }) => ({ kind, dx, dy, factor, c })));
}

export function MixedGuide({
  steps, language, constants, mathOptions, onApply, activeStage, onStageSelect,
}: MixedGuideProps) {
  const id = useId();
  const t = (zh: string, en: string) => language === 'zh' ? zh : en;
  const [target, setTarget] = useState('-2 f(3x-6)+1');
  const [undo, setUndo] = useState<{ before: TransformStep[]; applied: string } | null>(null);
  const analysis = useMemo(() => analyzeTarget(target, constants, mathOptions), [target, constants, mathOptions]);
  const explanations = useMemo(
    () => steps.map((step, index) => explainStep(step, index + 1, language)),
    [steps, language],
  );
  const final = useMemo(() => composeSteps(steps), [steps]);
  const canUndo = undo !== null && undo.applied === stepFingerprint(steps);
  const targetSteps = analysis.steps ?? [];
  const targetExplanations = useMemo(
    () => targetSteps.map((step, index) => explainStep(step, index + 1, language)),
    [analysis.steps, language],
  );
  const finalValid = Number.isFinite(final.ax) && Number.isFinite(final.bx)
    && Number.isFinite(final.ay) && Number.isFinite(final.by) && final.ax !== 0 && final.ay !== 0;

  const applyTarget = () => {
    if (!analysis.valid || !analysis.steps) return;
    const next = copySteps(analysis.steps);
    setUndo({ before: copySteps(steps), applied: stepFingerprint(next) });
    onApply(next);
  };

  const undoApply = () => {
    if (!undo || !canUndo) return;
    const before = copySteps(undo.before);
    setUndo(null);
    onApply(before);
  };

  return (
    <section className="mixed-guide" aria-labelledby={`${id}-heading`}>
      <header className="mixed-guide-heading">
        <span className="mixed-guide-kicker">DSE / {t('逐步推導', 'STEP-BY-STEP')}</span>
        <h3 id={`${id}-heading`}>{t('混合變換：把次序寫清楚', 'Mixed transformations: make the order explicit')}</h3>
        <p>{t('以下自動跟隨你選定的步驟，由上至下執行。每一步都作用於前一步的整個圖像；交換次序一般會改變答案。', 'This guide follows your chosen list, executed from top to bottom. Every step acts on the entire previous graph; changing the order generally changes the answer.')}</p>
      </header>

      <nav className="mixed-guide-stages" aria-label={t('選擇已執行步數', 'Select number of executed steps')}>
        {Array.from({ length: steps.length + 1 }, (_, stage) => (
          <button
            key={stage}
            type="button"
            className={activeStage === stage ? 'is-active' : ''}
            aria-pressed={activeStage === stage}
            disabled={!onStageSelect}
            onClick={() => onStageSelect?.(stage)}
          >
            {stage === 0 ? t('0 · 原圖', '0 · Original') : `${stage} · ${t('步驟', 'Stage')} ${stage}`}
          </button>
        ))}
      </nav>

      <div className={`mixed-guide-start ${activeStage === 0 ? 'is-active' : ''}`}>
        <span>{t('起點：令', 'Start: let')}</span>
        <div className="mixed-guide-formula"><Formula latex="g_0(x)=f(x)" /></div>
      </div>
      {steps.length === 0 && (
        <p className="mixed-guide-empty">{t('尚未加入步驟。原圖就是結果；可在上方編輯器加入變換，或用下方目標式分析器拆解。', 'No steps have been added. The original graph is the result; add transformations in the editor above or decompose a target below.')}</p>
      )}

      <ol className="mixed-guide-list">
        {explanations.map((item, index) => (
          <li key={steps[index].id} className={`mixed-guide-step ${activeStage === index + 1 ? 'is-active' : ''}`}>
            <div className="mixed-guide-step-heading">
              <button
                type="button"
                className="mixed-guide-step-number"
                aria-label={t(`選擇第 ${index + 1} 步後的圖像`, `Select the graph after step ${index + 1}`)}
                aria-pressed={activeStage === index + 1}
                disabled={!onStageSelect}
                onClick={() => onStageSelect?.(index + 1)}
              >{String(index + 1).padStart(2, '0')}</button>
              <h4>{item.title}</h4>
              {activeStage === index + 1 && <span className="mixed-guide-current">{t('目前階段', 'Selected stage')}</span>}
            </div>
            <p className="mixed-guide-instruction">{item.description}</p>
            <div className="mixed-guide-equations">
              <div>
                <span className="mixed-guide-label">{t('前一步 → 這一步', 'Previous → next')}</span>
                <div className="mixed-guide-formula"><Formula latex={item.recurrence} /></div>
              </div>
              <div>
                <span className="mixed-guide-label">{t('目前圖像上的點', 'Point on the current graph')}</span>
                <div className="mixed-guide-formula"><Formula latex={item.coordinateMap} /></div>
              </div>
            </div>
            <p className="mixed-guide-warning"><strong>{t('內外有別：', 'Inside / outside: ')}</strong>{item.warning}</p>
            <div className="mixed-guide-stage-result">
              <span className="mixed-guide-label">{t('代回原函數', 'In terms of the original function')}</span>
              <div className="mixed-guide-formula"><Formula latex={`g_{${index + 1}}(x)=${affineFormula('f', composeSteps(steps.slice(0, index + 1)))}`} /></div>
            </div>
          </li>
        ))}
      </ol>

      <section className="mixed-guide-final" aria-labelledby={`${id}-final-heading`}>
        <h4 id={`${id}-final-heading`}>{t('合成結果', 'Composite result')}</h4>
        <p>{t('以下座標映射由原圖上的點直接得到最後圖像上的點。', 'This coordinate map takes a point on the original graph directly to the final graph.')}</p>
        <div className="mixed-guide-formula"><Formula latex={coordinateMapLatex(final)} /></div>
        {finalValid ? (
          <div className="mixed-guide-formula"><Formula latex={`g(x)=g_{${steps.length}}(x)=${affineFormula('f', final)}`} /></div>
        ) : (
          <p className="mixed-guide-warning">{t('目前含有退化、數值下溢或非有限的變換，不能寫成可逆的合成變換。請修正伸縮比例。', 'The list contains a degenerate, underflowed or non-finite transformation and cannot be written as an invertible composite transformation. Correct the scale factor.')}</p>
        )}
      </section>

      <details className="mixed-guide-answer">
        <summary>{t('整潔的完整作答示例', 'Clean full-answer model')}</summary>
        <div className="mixed-guide-answer-body">
          <p>{t('由原函數的圖像開始，依次作以下變換：', 'Starting with the graph of the original function, carry out the following transformations in order:')}</p>
          {explanations.length > 0 ? (
            <ol>{explanations.map((item, index) => <li key={steps[index].id}>{item.description}</li>)}</ol>
          ) : <p>{t('不作任何變換。', 'Make no transformation.')}</p>}
          <p>{t('因此，原圖上一點的座標及最後的函數式為：', 'Hence the original point coordinates and the final function are related by:')}</p>
          <div className="mixed-guide-formula"><Formula latex={coordinateMapLatex(final)} /></div>
          {finalValid && <div className="mixed-guide-formula"><Formula latex={`g(x)=${affineFormula('f', final)}`} /></div>}
          <p className="mixed-guide-answer-hint">{t('作答提示：寫明每次平移的方向和單位、每次伸縮的軸及比例、每次反射的軸或直線；不要只抄目標式。次序需與中間函數及點的映射一致。', 'Answer-writing hint: state the direction and units of every translation, the axis and factor of every scaling, and the axis or line of every reflection. Do not merely copy the target formula. Your order must agree with the intermediate functions and point maps.')}</p>
        </div>
      </details>

      <section className="mixed-guide-target" aria-labelledby={`${id}-target-heading`}>
        <header>
          <span className="mixed-guide-kicker">{t('另一種入口', 'ANOTHER WAY IN')}</span>
          <h4 id={`${id}-target-heading`}>{t('由目標式拆解變換', 'Decompose a target formula')}</h4>
          <p>{t('支援 A f(Bx+C)+D，並使用左側 k、p、q、m、n 的設定。分解方法並不唯一；以下選用「水平伸縮 → 水平反射 → 水平平移 → 垂直伸縮 → 垂直反射 → 垂直平移」的實際執行次序，省略不改變圖像的步驟。', 'Supports A f(Bx+C)+D using the shared k, p, q, m, n settings. Decomposition is not unique. We choose the execution order: horizontal scaling → horizontal reflection → horizontal translation → vertical scaling → vertical reflection → vertical translation, omitting identity steps.')}</p>
        </header>
        <details>
          <summary>{t('開啟目標式分析器（不會自動更改步驟）', 'Open target analyser (never changes steps automatically)')}</summary>
          <div className="mixed-guide-target-body">
            <label className="mixed-guide-target-label" htmlFor={`${id}-target`}>{t('目標函數 g(x)', 'Target function g(x)')}</label>
            <input
              id={`${id}-target`}
              type="text"
              value={target}
              maxLength={2000}
              onChange={(event) => setTarget(event.target.value)}
              spellCheck={false}
              placeholder="-2 f(3x-6)+1"
              aria-describedby={`${id}-target-help ${id}-target-status`}
              aria-invalid={!analysis.valid}
            />
            <p id={`${id}-target-help`} className="mixed-guide-help">{t('可輸入 g(x)= 或 y=；支援分數、算術和省略乘號，例如 k f(mx-p)+q。共享常數與原函數使用相同數值及三角／對數模式（包括 sin、log 等）；目標式的數字運算先按分數精確整理，再轉為繪圖數值。', 'g(x)= or y= prefixes, fractions, arithmetic and implicit products such as k f(mx-p)+q are accepted. Shared constants use the same numerical values and trig/log modes as the original function, including sin and log. Target literals are simplified as exact fractions before conversion to plotting values.')}</p>
            <div id={`${id}-target-status`} className={`mixed-guide-target-status ${analysis.valid ? 'is-valid' : 'is-invalid'}`} aria-live="polite" aria-atomic="true">
              {!analysis.valid ? <p>{localizeTargetMessage(analysis.message, language)}</p> : (
                <>
                  <p><strong>{targetSteps.length === 0 ? t('目標與原圖相同：毋須變換。', 'The target is the original graph: no transformations are needed.') : t(`可分解為 ${targetSteps.length} 步；以下只作預覽。`, `Decomposes into ${targetSteps.length} steps; this is a preview only.`)}</strong></p>
                  {analysis.affine && (
                    <>
                      <div className="mixed-guide-formula"><Formula latex={`g(x)=${affineFormula('f', analysis.affine)}`} /></div>
                      <div className="mixed-guide-formula"><Formula latex={coordinateMapLatex(analysis.affine)} /></div>
                      <div className="mixed-guide-formula"><Formula latex={`A=${numberToLatex(analysis.affine.ay)},\\quad B=${numberToLatex(1 / analysis.affine.ax)},\\quad C=${numberToLatex(-analysis.affine.bx / analysis.affine.ax)},\\quad D=${numberToLatex(analysis.affine.by)}`} /></div>
                    </>
                  )}
                  <ol className="mixed-guide-target-steps">{targetExplanations.map((item, index) => <li key={targetSteps[index].id}>{item.description}</li>)}</ol>
                </>
              )}
            </div>
            <p className="mixed-guide-replace-note">{t('只有按下「套用並取代全部步驟」才會更改混合版列表，不會附加。可立即復原；若再手動編輯，這裡的復原會停用。', 'Only “Apply & replace all steps” changes the mixed list; it replaces, never appends. You can undo immediately; further manual edits disable this undo.')}</p>
            <div className="mixed-guide-target-actions">
              <button type="button" className="mixed-guide-apply" disabled={!analysis.valid} onClick={applyTarget}>{t('套用並取代全部步驟', 'Apply & replace all steps')}</button>
              {undo && <button type="button" className="mixed-guide-undo" disabled={!canUndo} onClick={undoApply}>{t('復原這次套用', 'Undo this apply')}</button>}
            </div>
          </div>
        </details>
      </section>
    </section>
  );
}
