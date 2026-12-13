/** Como cada op pendente do modo Comentar aparece na página antes de salvar (o mais perto possível do arquivo final). */
import type { ComponentType } from 'react';
import { StickyNote, Trash2 } from 'lucide-react';
import type { PageViewport } from '../../../core/pdf/engine';
import type { EditOp, RGB } from '../../../core/edit/ops';
import { pdfRectToLocalBox } from '../../../core/pdf/coords';
import { useComment } from './store';

type P = { op: EditOp; viewport: PageViewport };
const css = (c: RGB, a = 1) => `rgb(${c.map(v => Math.round(v * 255)).join(' ')} / ${a})`;

function HighlightPreview({ op, viewport }: P) {
  if (op.kind !== 'highlight') return null;
  const bg = css(op.color, op.opacity ?? 0.4);
  return <>{op.quads.map((q, j) => (
    <div key={j} className="pointer-events-none absolute mix-blend-multiply" style={{ ...pdfRectToLocalBox(q, viewport), background: bg }} />
  ))}</>;
}

/** Sublinhado e riscado: a tela já está "em pé", então a linha fica na base (ou no meio) da caixa local. */
function LinePreview({ op, viewport }: P) {
  if (op.kind !== 'underline' && op.kind !== 'strike') return null;
  return <>{op.quads.map((q, j) => {
    const b = pdfRectToLocalBox(q, viewport);
    const lw = Math.max(1, b.height * 0.07);
    const top = op.kind === 'underline' ? b.top + b.height - lw - b.height * 0.04 : b.top + b.height * 0.55 - lw / 2;
    return <div key={j} className="pointer-events-none absolute" style={{ left: b.left, top, width: b.width, height: lw, background: css(op.color, op.opacity ?? 1) }} />;
  })}</>;
}

function InkPreview({ op, viewport }: P) {
  if (op.kind !== 'ink') return null;
  const d = op.paths.map(path => {
    const pts = path.map(([x, y]) => viewport.convertToViewportPoint(x, y));
    if (!pts.length) return '';
    return `M${pts.map(p => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' L')}${pts.length === 1 ? ' l0.01 0' : ''}`;
  }).join(' ');
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden>
      <path d={d} fill="none" stroke={css(op.color)} strokeOpacity={op.opacity ?? 1} strokeWidth={op.width * viewport.scale} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function NotePreview({ op, viewport }: P) {
  if (op.kind !== 'note') return null;
  const [x, y] = viewport.convertToViewportPoint(op.at[0], op.at[1]);
  const s = Math.max(18, 20 * viewport.scale);
  return (
    <div className="pointer-events-none absolute flex items-center justify-center rounded-sm border border-text/40 text-text shadow-card"
      style={{ left: x - s / 2, top: y - s / 2, width: s, height: s, background: css(op.color) }}>
      <StickyNote style={{ width: s * 0.7, height: s * 0.7 }} />
    </div>
  );
}

function FreeTextPreview({ op, viewport }: P) {
  if (op.kind !== 'freeText') return null;
  const b = pdfRectToLocalBox(op.rect, viewport);
  return (
    <div className="pointer-events-none absolute overflow-visible whitespace-pre-wrap break-words p-[2px] leading-[1.2]"
      style={{ ...b, fontFamily: 'Helvetica, Arial, sans-serif', fontSize: op.size * viewport.scale, color: css(op.color) }}>
      {op.text}
    </div>
  );
}

/** Anotação salva marcada para apagar: tarja com contorno tracejado (some de verdade ao salvar). */
function DeletePreview({ op, viewport }: P) {
  const rect = useComment(s => (op.kind === 'deleteAnnot' ? s.savedRects[op.annotId] : undefined));
  if (op.kind !== 'deleteAnnot' || !rect) return null;
  const b = pdfRectToLocalBox(rect, viewport);
  return (
    <div className="pointer-events-none absolute flex items-center justify-center rounded-sm border-2 border-dashed border-danger text-danger"
      style={{ left: b.left - 2, top: b.top - 2, width: b.width + 4, height: b.height + 4 }}>
      <span className="pdf-paper absolute inset-0 opacity-70" />
      <Trash2 className="relative h-4 w-4" aria-hidden />
    </div>
  );
}

export const commentPreviews: Partial<Record<EditOp['kind'], ComponentType<P>>> = {
  highlight: HighlightPreview,
  underline: LinePreview,
  strike: LinePreview,
  ink: InkPreview,
  note: NotePreview,
  freeText: FreeTextPreview,
  deleteAnnot: DeletePreview,
};
