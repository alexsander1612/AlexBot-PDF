/** Editor no lugar da caixa de texto livre: digita sobre a página e vira uma op freeText ao confirmar. */
import { useEffect, useRef, useState } from 'react';
import type { ViewerCtx } from '../../../types';
import type { PageViewport } from '../../../../core/pdf/engine';
import type { EditOp } from '../../../../core/edit/ops';
import { pdfRectToLocalBox } from '../../../../core/pdf/coords';
import { Button } from '../../../../ui/primitives';
import { useComment, colorRgb, textSizes, newId, type TextDraft } from '../store';
import { MAX_COMMENT } from '../TextDialog';

export default function TextBoxEditor({ ctx, draft, viewport, onDone }: { ctx: ViewerCtx; draft: TextDraft; viewport: PageViewport; onDone(): void }) {
  const { color, level } = useComment();
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  const box = pdfRectToLocalBox(draft.rect, viewport);
  const size = textSizes[level];
  const rgb = colorRgb(color);

  const commit = () => {
    if (text.trim()) {
      // `author` vai junto (o handler usa no /T); o contrato do freeText ainda não tem o campo
      const op = { id: newId(), kind: 'freeText' as const, pageIndex: draft.pageIndex, rect: draft.rect, text, size, color: rgb, author: ctx.settings.author };
      const asOp: EditOp = op;
      ctx.push(asOp);
    }
    onDone();
  };

  return (
    <div className="pointer-events-auto absolute z-[4]" style={{ left: box.left, top: box.top, width: Math.max(box.width, 120) }}
      onPointerDown={e => e.stopPropagation()}>
      <textarea ref={ref} value={text} maxLength={MAX_COMMENT} aria-label="Texto da caixa"
        onChange={e => { setText(e.target.value); const t = e.target; t.style.height = 'auto'; t.style.height = `${Math.max(t.scrollHeight, box.height)}px`; }}
        onKeyDown={e => { if (e.key === 'Escape') onDone(); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) commit(); }}
        placeholder="Digite aqui"
        className="block w-full resize-none overflow-hidden rounded-sm border-2 border-dashed border-accent bg-transparent p-[2px] leading-[1.2] outline-none"
        style={{ minHeight: box.height, fontFamily: 'Helvetica, Arial, sans-serif', fontSize: size * viewport.scale, color: `rgb(${rgb.map(v => Math.round(v * 255)).join(' ')})` }} />
      <div className="mt-1 flex justify-end gap-2">
        <Button size="sm" variant="secondary" onClick={onDone}>Cancelar</Button>
        <Button size="sm" onClick={commit}>Pronto</Button>
      </div>
    </div>
  );
}
