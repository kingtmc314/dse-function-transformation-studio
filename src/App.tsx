import { useEffect, useMemo, useState } from 'react';
import { Formula } from './components/Formula';
import { GraphCanvas } from './components/GraphCanvas';
import { AnimationControls, useTransformationPlayback } from './components/AnimationControls';
import { MixedGuide } from './components/MixedGuide';
import { compileFunction, detectReciprocalAsymptotes, expressionToLatex, type ConstantValues, type MathOptions } from './lib/math';
import { affineFormula, composeSteps, numberToLatex } from './lib/transforms';
import { constrainRange } from './lib/graphGeometry';
import type { GraphRange, TransformKind, TransformStep } from './types';

type Language = 'zh' | 'en';
type Topic = 'translate' | 'scale' | 'axis-reflect' | 'line-reflect' | 'mix';

type Lesson = { tag: string; rule: string; reading: string; warning: string };

const initialRange: GraphRange = { xmin: -8, xmax: 8, ymin: -6, ymax: 6 };
const examples = [
  { zh: '二次函數', en: 'Quadratic', value: 'x^2 - 4' },
  { zh: '反比例函數', en: 'Reciprocal', value: 'k / x' },
  { zh: '含參數', en: 'Parameters', value: 'k(x - p)^2 + q' },
  { zh: '絕對值', en: 'Modulus', value: 'abs(x - p) + q' },
  { zh: '根式', en: 'Root', value: 'sqrt(x)' },
];

const topicMeta: Array<{ id: Topic; index: string; zh: string; en: string }> = [
  { id: 'translate', index: '01', zh: '平移', en: 'Translation' },
  { id: 'scale', index: '02', zh: '放大、縮小', en: 'Scaling' },
  { id: 'axis-reflect', index: '03', zh: '座標軸反射', en: 'Axis reflection' },
  { id: 'line-reflect', index: '04', zh: '直線反射', en: 'Line reflection' },
  { id: 'mix', index: '05', zh: '混合版', en: 'Mix transformations' },
];

function valueOrZero(value: string): number {
  const next = Number(value);
  return Number.isFinite(next) ? next : 0;
}

function NumericField({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
}) {
  return (
    <label className="numeric-field">
      <span>{label}</span>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(event) => onChange(valueOrZero(event.target.value))}
      />
    </label>
  );
}

function App() {
  const [language, setLanguage] = useState<Language>('zh');
  const [expression, setExpression] = useState('k(x - p)^2 + q');
  const [constants, setConstants] = useState<ConstantValues>({ k: '1', p: '0', q: '0', m: '1', n: '0' });
  const [translation, setTranslation] = useState({ dx: 2, dy: 1 });
  const [scaling, setScaling] = useState({ x: 2, y: 1.5 });
  const [axisReflection, setAxisReflection] = useState({ x: false, y: false });
  const [lineReflection, setLineReflection] = useState({ orientation: 'horizontal' as 'horizontal' | 'vertical', c: 2 });
  const [mixSteps, setMixSteps] = useState<TransformStep[]>([]);
  const [mixKind, setMixKind] = useState<TransformKind>('translate');
  const [mixValues, setMixValues] = useState({ a: 2, b: 1 });
  const [showIntermediate, setShowIntermediate] = useState(true);
  const [range, setRange] = useState<GraphRange>(initialRange);
  const [mathOptions, setMathOptions] = useState<MathOptions>({ angleUnit: 'radians', logBase: '10' });
  const playback = useTransformationPlayback(mixSteps, `${expression}|${JSON.stringify(constants)}|${JSON.stringify(mathOptions)}`);

  const zh = language === 'zh';
  const t = (chinese: string, english: string) => (zh ? chinese : english);
  const compiled = useMemo(() => compileFunction(expression, constants, language, mathOptions), [expression, constants, language, mathOptions]);
  const rawLatex = useMemo(() => expressionToLatex(expression, mathOptions), [expression, mathOptions]);
  const asymptotes = useMemo(() => detectReciprocalAsymptotes(expression, constants, mathOptions), [expression, constants, mathOptions]);

  useEffect(() => {
    const targetId = window.location.hash.slice(1);
    if (!targetId) return undefined;
    const frame = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => document.getElementById(targetId)?.scrollIntoView());
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const translationSteps = useMemo<TransformStep[]>(
    () => [{ id: 'translation-preview', kind: 'translate', dx: translation.dx, dy: translation.dy }],
    [translation],
  );
  const scaleSteps = useMemo<TransformStep[]>(
    () => [
      { id: 'scale-x-preview', kind: 'scale-x', factor: scaling.x },
      { id: 'scale-y-preview', kind: 'scale-y', factor: scaling.y },
    ],
    [scaling],
  );
  const axisReflectionSteps = useMemo<TransformStep[]>(
    () => [
      ...(axisReflection.x ? [{ id: 'reflect-x-preview', kind: 'reflect-x' as const }] : []),
      ...(axisReflection.y ? [{ id: 'reflect-y-preview', kind: 'reflect-y' as const }] : []),
    ],
    [axisReflection],
  );
  const lineReflectionSteps = useMemo<TransformStep[]>(
    () => [{
      id: 'line-reflection-preview',
      kind: lineReflection.orientation === 'horizontal' ? 'reflect-horizontal' : 'reflect-vertical',
      c: lineReflection.c,
    }],
    [lineReflection],
  );

  const stepsFor = (section: Topic): TransformStep[] => {
    switch (section) {
      case 'translate': return translationSteps;
      case 'scale': return scaleSteps;
      case 'axis-reflect': return axisReflectionSteps;
      case 'line-reflect': return lineReflectionSteps;
      case 'mix': return mixSteps;
    }
  };

  const lessonFor = (section: Topic): Lesson => {
    switch (section) {
      case 'translate':
        return {
          tag: t('Part 1 · 平移', 'Part 1 · Translation'),
          rule: 'g(x)=f(x-h)+k',
          reading: t('外加 k：向上 k；內部 x−h：向右 h。', 'Outside +k moves up k; inside x−h moves right h.'),
          warning: t('常見錯誤：把 f(x−h) 誤讀為向左 h。', 'Common trap: reading f(x−h) as left h.'),
        };
      case 'scale':
        return {
          tag: t('Part 2 · 放大、縮小', 'Part 2 · Scaling'),
          rule: 'g(x)=a f\\!\\left(\\frac{x}{b}\\right)',
          reading: t('外部 a 改變 y 值；內部 x/b 令圖像沿 x 軸伸縮 b 倍。', 'External a changes y-values; x/b scales horizontally by b.'),
          warning: t('常見錯誤：內部係數與 x 軸伸縮倍數互為倒數。', 'Common trap: the inside coefficient is reciprocal to the horizontal scale.'),
        };
      case 'axis-reflect':
        return {
          tag: t('Part 3 · 關於座標軸反射', 'Part 3 · Axis reflection'),
          rule: 'y=-f(x)\\quad\\text{or}\\quad y=f(-x)',
          reading: t('負號在函數外：關於 x 軸；負號在 x：關於 y 軸。', 'A negative outside reflects in x-axis; a negative in x reflects in y-axis.'),
          warning: t('常見錯誤：只看負號，不辨別它在函數內或外。', 'Common trap: seeing a minus sign but not its position.'),
        };
      case 'line-reflect':
        return {
          tag: t('Part 4 · 關於直線反射', 'Part 4 · Reflection in a line'),
          rule: lineReflection.orientation === 'horizontal' ? 'g(x)=2c-f(x)' : 'g(x)=f(2c-x)',
          reading: t('反射線會在圖上以紫色虛線標示；兩邊的垂直／水平距離相等。', 'The purple dashed line is the mirror; perpendicular distances on its two sides are equal.'),
          warning: t('常見錯誤：把 y=c 和 x=c 的公式互換。', 'Common trap: interchanging the formulas for y=c and x=c.'),
        };
      case 'mix':
        return {
          tag: t('Part 5 · 混合版', 'Part 5 · Mixed transformations'),
          rule: 'g(x)=A\\,f\\!\\left(\\frac{x-B}{C}\\right)+D',
          reading: t('由上至下的步驟就是實際執行次序；每一步都保留在工作紙上。', 'The top-to-bottom list is the execution order; every stage remains on the worksheet.'),
          warning: t('常見錯誤：交換變換次序。一般而言，次序改變會得到不同圖像。', 'Common trap: swapping the order. In general, a new order gives a different graph.'),
        };
    }
  };

  const draftStep = (): TransformStep => {
    const id = `mix-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    switch (mixKind) {
      case 'translate': return { id, kind: 'translate', dx: mixValues.a, dy: mixValues.b };
      case 'scale-x':
      case 'scale-y': return { id, kind: mixKind, factor: mixValues.a };
      case 'reflect-vertical':
      case 'reflect-horizontal': return { id, kind: mixKind, c: mixValues.a };
      default: return { id, kind: mixKind };
    }
  };

  const stepName = (step: TransformStep) => {
    switch (step.kind) {
      case 'translate': return <>{t('平移 ', 'Translate ')}<Formula latex={`\\left(${numberToLatex(step.dx ?? 0)},${numberToLatex(step.dy ?? 0)}\\right)`} /></>;
      case 'scale-x': return <>{t('沿 x 軸伸縮 ', 'Scale along x by ')}<Formula latex={numberToLatex(step.factor ?? 1)} />{t(' 倍', '')}</>;
      case 'scale-y': return <>{t('沿 y 軸伸縮 ', 'Scale along y by ')}<Formula latex={numberToLatex(step.factor ?? 1)} />{t(' 倍', '')}</>;
      case 'reflect-x': return t('關於 x 軸反射', 'Reflect in x-axis');
      case 'reflect-y': return t('關於 y 軸反射', 'Reflect in y-axis');
      case 'reflect-vertical': return <>{t('關於 ', 'Reflect in ')}<Formula latex={`x=${numberToLatex(step.c ?? 0)}`} />{t(' 反射', '')}</>;
      case 'reflect-horizontal': return <>{t('關於 ', 'Reflect in ')}<Formula latex={`y=${numberToLatex(step.c ?? 0)}`} />{t(' 反射', '')}</>;
    }
  };

  const moveStep = (index: number, direction: -1 | 1) => {
    setMixSteps((current) => {
      const nextIndex = index + direction;
      if (nextIndex < 0 || nextIndex >= current.length) return current;
      const next = [...current];
      [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
      return next;
    });
  };

  const zoom = (factor: number) => {
    setRange((current) => {
      const xCenter = (current.xmin + current.xmax) / 2;
      const yCenter = (current.ymin + current.ymax) / 2;
      const xHalf = ((current.xmax - current.xmin) / 2) * factor;
      const yHalf = ((current.ymax - current.ymin) / 2) * factor;
      return constrainRange({ xmin: xCenter - xHalf, xmax: xCenter + xHalf, ymin: yCenter - yHalf, ymax: yCenter + yHalf });
    });
  };

  const renderTopicControls = (section: Topic) => {
    if (section === 'translate') {
      return <div className="control-stack">
        <p>{t('正數代表向右／向上；負數代表向左／向下。', 'Positive values mean right/up; negative values mean left/down.')}</p>
        <div className="input-pair">
          <NumericField label={t('水平 h', 'Horizontal h')} value={translation.dx} onChange={(dx) => setTranslation((current) => ({ ...current, dx }))} min={-8} max={8} />
          <NumericField label={t('垂直 k', 'Vertical k')} value={translation.dy} onChange={(dy) => setTranslation((current) => ({ ...current, dy }))} min={-8} max={8} />
        </div>
        <div className="slider-pair">
          <label>{t('左右', 'Left / right')}<input type="range" min="-6" max="6" step="1" value={translation.dx} onChange={(event) => setTranslation((current) => ({ ...current, dx: valueOrZero(event.target.value) }))} /></label>
          <label>{t('上下', 'Down / up')}<input type="range" min="-6" max="6" step="1" value={translation.dy} onChange={(event) => setTranslation((current) => ({ ...current, dy: valueOrZero(event.target.value) }))} /></label>
        </div>
      </div>;
    }
    if (section === 'scale') {
      return <div className="control-stack">
        <p>{t('比例大於 1 為放大；介乎 0 與 1 為縮小。', 'A factor above 1 enlarges; a factor between 0 and 1 reduces.')}</p>
        <div className="input-pair">
          <NumericField label={t('沿 x 軸 b', 'Along x, b')} value={scaling.x} onChange={(x) => setScaling((current) => ({ ...current, x }))} min={0} step={0.25} />
          <NumericField label={t('沿 y 軸 a', 'Along y, a')} value={scaling.y} onChange={(y) => setScaling((current) => ({ ...current, y }))} min={0} step={0.25} />
        </div>
        {(scaling.x <= 0 || scaling.y <= 0) && <p className="input-error">{t('伸縮倍數須大於 0；如要負號效果，請使用反射。數值不會被自動改為另一個倍數。', 'Scale factors must be positive; use reflection for a negative sign. Values are not silently replaced.')}</p>}
        <div className="slider-pair">
          <label>{t('x 軸比例', 'x factor')}<input type="range" min="0.25" max="4" step="0.25" value={scaling.x} onChange={(event) => setScaling((current) => ({ ...current, x: valueOrZero(event.target.value) }))} /></label>
          <label>{t('y 軸比例', 'y factor')}<input type="range" min="0.25" max="4" step="0.25" value={scaling.y} onChange={(event) => setScaling((current) => ({ ...current, y: valueOrZero(event.target.value) }))} /></label>
        </div>
      </div>;
    }
    if (section === 'axis-reflect') {
      return <div className="axis-toggle-grid">
        <button className={axisReflection.x ? 'active' : ''} onClick={() => setAxisReflection((current) => ({ ...current, x: !current.x }))} aria-pressed={axisReflection.x}>
          <span>↕</span>{t('關於 x 軸', 'in x-axis')}
        </button>
        <button className={axisReflection.y ? 'active' : ''} onClick={() => setAxisReflection((current) => ({ ...current, y: !current.y }))} aria-pressed={axisReflection.y}>
          <span>↔</span>{t('關於 y 軸', 'in y-axis')}
        </button>
      </div>;
    }
    if (section === 'line-reflect') {
      return <div className="control-stack">
        <div className="segmented-control">
          <button className={lineReflection.orientation === 'horizontal' ? 'selected' : ''} onClick={() => setLineReflection((current) => ({ ...current, orientation: 'horizontal' }))}>{t('水平線 y=c', 'Horizontal y=c')}</button>
          <button className={lineReflection.orientation === 'vertical' ? 'selected' : ''} onClick={() => setLineReflection((current) => ({ ...current, orientation: 'vertical' }))}>{t('鉛垂線 x=c', 'Vertical x=c')}</button>
        </div>
        <NumericField label={lineReflection.orientation === 'horizontal' ? 'c  (y=c)' : 'c  (x=c)'} value={lineReflection.c} onChange={(c) => setLineReflection((current) => ({ ...current, c }))} min={-8} max={8} step={0.5} />
        <label className="single-slider">c<input type="range" min="-6" max="6" step="0.5" value={lineReflection.c} onChange={(event) => setLineReflection((current) => ({ ...current, c: valueOrZero(event.target.value) }))} /></label>
      </div>;
    }
    return <div className="mix-editor">
      <p>{t('加入任意數量的步驟。用箭嘴改變次序，圖像會即時以該次序重算。', 'Add any number of steps. Arrow controls change the order and recompute the graph immediately.')}</p>
      <div className="mix-form">
        <label className="select-field"><span>{t('變換', 'Transformation')}</span><select value={mixKind} onChange={(event) => setMixKind(event.target.value as TransformKind)}>
          <option value="translate">{t('平移', 'Translation')}</option><option value="scale-x">{t('沿 x 軸伸縮', 'Scale along x')}</option><option value="scale-y">{t('沿 y 軸伸縮', 'Scale along y')}</option><option value="reflect-x">{t('關於 x 軸反射', 'Reflect in x-axis')}</option><option value="reflect-y">{t('關於 y 軸反射', 'Reflect in y-axis')}</option><option value="reflect-horizontal">{t('關於 y=c 反射', 'Reflect in y=c')}</option><option value="reflect-vertical">{t('關於 x=c 反射', 'Reflect in x=c')}</option>
        </select></label>
        {mixKind === 'translate' && <><NumericField label={t('水平 h', 'Horizontal h')} value={mixValues.a} onChange={(a) => setMixValues((current) => ({ ...current, a }))} /><NumericField label={t('垂直 k', 'Vertical k')} value={mixValues.b} onChange={(b) => setMixValues((current) => ({ ...current, b }))} /></>}
        {(mixKind === 'scale-x' || mixKind === 'scale-y') && <NumericField label={t('比例', 'Factor')} value={mixValues.a} onChange={(a) => setMixValues((current) => ({ ...current, a }))} min={0} step={0.25} />}
        {(mixKind === 'reflect-horizontal' || mixKind === 'reflect-vertical') && <NumericField label="c" value={mixValues.a} onChange={(a) => setMixValues((current) => ({ ...current, a }))} step={0.5} />}
        <button className="add-step" disabled={(mixKind === 'scale-x' || mixKind === 'scale-y') && mixValues.a <= 0} onClick={() => setMixSteps((current) => [...current, draftStep()])}>+ {t('加入步驟', 'Add step')}</button>
      </div>
      {(mixKind === 'scale-x' || mixKind === 'scale-y') && mixValues.a <= 0 && <p className="input-error">{t('伸縮倍數須大於 0；負號請以反射步驟表示。', 'Enter a positive factor; represent a negative sign as a reflection step.')}</p>}
      <div className="step-list" aria-live="polite">
        {mixSteps.length === 0 && <div className="empty-steps">{t('還未加入步驟。由上方選擇第一個變換。', 'No steps yet. Choose your first transformation above.')}</div>}
        {mixSteps.map((step, index) => {
          const stage = composeSteps(mixSteps.slice(0, index + 1));
          return <div className={`mix-step ${playback.frame.stage === index + 1 ? 'is-active' : ''}`} key={step.id}>
            <button className="step-number stage-jump" onClick={() => playback.seek(index + 1)} aria-label={t(`查看第 ${index + 1} 步圖像`, `View stage ${index + 1}`)}>{String(index + 1).padStart(2, '0')}</button>
            <div><strong>{stepName(step)}</strong><Formula latex={`g_{${index + 1}}(x)=${affineFormula('f', stage)}`} /></div>
            <div className="step-actions"><button disabled={index === 0} onClick={() => moveStep(index, -1)} aria-label={t('向上移動', 'Move up')}>↑</button><button disabled={index === mixSteps.length - 1} onClick={() => moveStep(index, 1)} aria-label={t('向下移動', 'Move down')}>↓</button><button onClick={() => setMixSteps((current) => current.filter((item) => item.id !== step.id))} aria-label={t('刪除步驟', 'Remove step')}>×</button></div>
          </div>;
        })}
      </div>
      <div className="mix-footer"><span className={mixSteps.length >= 2 ? 'ready' : ''}>{mixSteps.length >= 2 ? t('已符合：兩個或以上變換。', 'Ready: two or more transformations.') : t('提示：混合版需加入最少兩個變換。', 'Tip: mixed mode needs at least two transformations.')}</span><button className="text-button" onClick={() => setMixSteps([])} disabled={mixSteps.length === 0}>{t('清空全部', 'Clear all')}</button></div>
    </div>;
  };

  return (
    <main>
      <header className="site-header">
        <a className="brand" href="#workspace" aria-label="DSE Graph Studio">
          <span className="brand-mark"><span className="mini-axis">⌁</span></span>
          <span><b>DSE</b><em>{t('函數圖像變換工作室', 'Function Transformation Studio')}</em></span>
        </a>
        <div className="header-actions">
          <span className="dse-tag">HKDSE · Mathematics</span>
          <div className="language-switch" role="group" aria-label="Language">
            <button className={zh ? 'selected' : ''} onClick={() => setLanguage('zh')}>繁</button><button className={!zh ? 'selected' : ''} onClick={() => setLanguage('en')}>EN</button>
          </div>
        </div>
      </header>

      <section className="masthead">
        <div className="masthead-index">DSE / ALGEBRA / 04</div>
        <div>
          <p className="eyebrow">{t('動手推導，而非只記規則', 'Derive it. Do not merely memorise it.')}</p>
          <h1>{t('把五種變換，完整展開在一張工作紙上。', 'Keep all five transformations open on one worksheet.')}</h1>
        </div>
        <p className="masthead-note">{t('同一條原始函數會同步套用至五個 Part；點選下方導覽可跳至指定章節。', 'The same original function feeds all five parts; use the navigation below to jump to a chapter.')}</p>
      </section>

      <nav className="topic-nav" aria-label={t('變換專題章節', 'Transformation chapters')}>
        {topicMeta.map((item) => <a key={item.id} href={`#part-${item.id}`}><span>{item.index}</span><b>{zh ? item.zh : item.en}</b><small>{t('跳至', 'Jump')}</small></a>)}
      </nav>

      <section id="workspace" className="workspace">
        <aside className="function-sidebar">
          <div className="section-kicker">{t('共享原始函數', 'Shared original function')}</div>
          <label className="function-entry">
            <span>f(x) =</span>
            <input value={expression} onChange={(event) => setExpression(event.target.value)} placeholder="e.g. k(x-p)^2+q" spellCheck="false" />
          </label>
          <p className="input-help">{t('支援 DSE 常用 k(x-p)^2+q、^、sqrt(x)、abs(x)、sin(x)、log(x)；可輸入 f(x)= 或 y=。', 'Supports DSE-style k(x-p)^2+q, ^, sqrt(x), abs(x), sin(x), log(x); f(x)= or y= also work.')}</p>
          {!compiled.valid && <div className="input-error">{compiled.message}</div>}
          <div className="formula-preview"><Formula latex={`f(x)=${rawLatex}`} block /></div>
          <div className="math-mode-controls">
            <label>{t('三角函數單位', 'Trigonometric unit')}<select value={mathOptions.angleUnit} onChange={(event) => setMathOptions((current) => ({ ...current, angleUnit: event.target.value as MathOptions['angleUnit'] }))}><option value="radians">{t('弧度 rad', 'Radians')}</option><option value="degrees">{t('角度 °', 'Degrees')}</option></select></label>
            <label>{t('log(x) 的底數', 'Base of log(x)')}<select value={mathOptions.logBase} onChange={(event) => setMathOptions((current) => ({ ...current, logBase: event.target.value as MathOptions['logBase'] }))}><option value="10">10 · DSE</option><option value="e">e</option></select></label>
            <p className="input-help">{t('ln(x) 固定為自然對數；log(x,b) 可指定底數。圖像只顯示實數定義域。常數須設定數值，不能唯一繪出未指定參數的圖像。', 'ln(x) is always natural log; log(x,b) sets its base. Only the real domain is plotted. Unassigned parameters have no unique numerical graph.')}</p>
          </div>
          {compiled.valid && <div className="numeric-function-preview"><small>{t('實際繪圖函數（代入常數後）', 'Actual plotted function (constants substituted)')}</small><Formula latex={`f(x)=${compiled.numericLatex}`} block /></div>}
          <div className="example-row" aria-label={t('函數例子', 'Function examples')}>
            {examples.map((example) => <button key={example.value} className={expression === example.value ? 'selected' : ''} onClick={() => setExpression(example.value)}>{zh ? example.zh : example.en}</button>)}
          </div>

          <div className="constants-card">
            <div className="constants-heading"><b>{t('未知常數設定', 'Unknown constants')}</b><small>{t('可輸入精確式，如 sqrt(2)', 'Exact input accepted, e.g. sqrt(2)')}</small></div>
            <div className="constants-grid">
              {(Object.keys(constants) as Array<keyof ConstantValues>).map((key) => <label key={key}><span>{key}</span><input value={constants[key]} onChange={(event) => setConstants((current) => ({ ...current, [key]: event.target.value }))} inputMode="text" /></label>)}
            </div>
          </div>

          <div className="shared-note"><span>↻</span>{t('修改後會即時同步至下方所有五個 Part。', 'Changes redraw all five parts below immediately.')}</div>
          <div className="view-controls">
            <div><b>{t('同步檢視座標平面', 'Synchronized graph view')}</b><span>{t('拖曳任一圖像可平移；滾輪可縮放全部圖像。', 'Drag any graph to pan; scroll to zoom every graph.')}</span></div>
            <div className="view-buttons"><button onClick={() => zoom(0.8)} aria-label={t('放大', 'Zoom in')}>＋</button><button onClick={() => zoom(1.25)} aria-label={t('縮小', 'Zoom out')}>−</button><button onClick={() => setRange(initialRange)}>{t('重設', 'Reset')}</button></div>
            <label className="toggle-row"><input type="checkbox" checked={showIntermediate} onChange={(event) => setShowIntermediate(event.target.checked)} /><span>{t('顯示中間圖像', 'Show intermediate graphs')}</span></label>
          </div>
        </aside>

        <div className="main-workspace" aria-label={t('五個完整變換工作區', 'Five complete transformation workspaces')}>
          {topicMeta.map((item) => {
            const steps = stepsFor(item.id);
            const affine = composeSteps(steps);
            const lesson = lessonFor(item.id);
            const validTransform = affine.ax !== 0 && affine.ay !== 0 && Object.values(affine).every(Number.isFinite) && steps.every((step) => !step.kind.startsWith('scale-') || (step.factor ?? 1) > 0);
            return <section className={`chapter-section chapter-${item.id}`} id={`part-${item.id}`} key={item.id} aria-labelledby={`chapter-title-${item.id}`}>
              <div className="chapter-rail"><span>{item.index}</span><div><b>{t('完整工作區', 'Full workspace')}</b><small>{t('所有控制、公式與圖像均在此保留。', 'Controls, formulae, and graph remain open here.')}</small></div></div>
              <section className="lesson-card">
                <div><span className="lesson-tag">{lesson.tag}</span><h2 id={`chapter-title-${item.id}`}>{zh ? item.zh : item.en}</h2></div>
                <div className="lesson-rule"><Formula latex={lesson.rule} block /></div>
                <div className="lesson-copy"><p><b>{t('判讀：', 'Read it: ')}</b>{lesson.reading}</p><p><b>{t('易錯位：', 'Watch out: ')}</b>{lesson.warning}</p></div>
              </section>

              <section className="control-card">
                <div className="card-heading"><span>{t('即時控制', 'Live controls')}</span><p>{t('改動後即時重繪', 'Replots immediately')}</p></div>
                {renderTopicControls(item.id)}
              </section>

              <section className="formula-strip">
                <div><small>{t('起點', 'Start')}</small><Formula latex={`f(x)=${rawLatex}`} block /></div>
                <span className="formula-arrow">→</span>
                <div className="result-formula"><small>{t('本 Part 最終結果', 'This part final result')}</small>{validTransform ? <Formula latex={`g(x)=${affineFormula('f', affine)}`} block /> : <span>{t('請修正伸縮倍數；或變換已超出數值範圍。', 'Correct the factors, or the transformation exceeds numerical range.')}</span>}</div>
              </section>

              {item.id === 'mix' && <AnimationControls steps={mixSteps} language={language} {...playback} />}
              {compiled.valid && validTransform ? <GraphCanvas evaluator={compiled.evaluator} steps={steps} range={range} onRangeChange={setRange} showIntermediate={showIntermediate} originalAsymptotes={asymptotes} language={language} animation={item.id === 'mix' ? playback.frame : undefined} /> : <div className="input-error">{compiled.message ?? t('請輸入有效且大於 0 的伸縮倍數，或減少極端變換。', 'Enter valid positive factors or reduce extreme transformations.')}</div>}
              {item.id === 'mix' && <MixedGuide steps={mixSteps} language={language} constants={constants} mathOptions={mathOptions} onApply={setMixSteps} activeStage={playback.frame.stage} onStageSelect={playback.seek} />}
            </section>;
          })}

          <section className="exact-note">
            <span>∴</span><p>{t('公式及點座標變換由同一套運算產生；圖像以有限的自適應實數取樣繪製。標記及切線為數值近似，漸近線只在可辨認的函數類型中偵測；沒有標記不代表不存在。可開啟各圖的座標核對面板，或放大視窗檢查極窄與高頻細節。', 'Formulae and coordinate mappings share one transformation engine; curves use finite adaptive real sampling. Features and tangents are numerical approximations, and asymptotes are detected for recognised function types only. An absent label does not prove absence. Open the coordinate inspector or zoom in on narrow and high-frequency details.')}</p>
          </section>
        </div>
      </section>
      <footer><span>© DSE Function Transformation Studio</span><span>{t('以香港 DSE 課程用語編寫 · 全部五個 Part 於此頁展開', 'Written with HKDSE course terminology · all five parts open on this page')}</span></footer>
    </main>
  );
}

export default App;
