import katex from 'katex';

interface FormulaProps {
  latex: string;
  block?: boolean;
  className?: string;
}

export function Formula({ latex, block = false, className = '' }: FormulaProps) {
  const html = katex.renderToString(latex, {
    displayMode: block,
    throwOnError: false,
    strict: 'ignore',
    trust: false,
  });

  return (
    <span
      className={`formula ${block ? 'formula-block' : ''} ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
