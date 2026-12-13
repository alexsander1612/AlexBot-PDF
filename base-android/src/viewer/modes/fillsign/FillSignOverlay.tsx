/**
 * PageOverlay do modo Preencher e assinar: campos do formulário, itens pendentes e a paleta.
 * Toque numa área vazia abre a paleta (ou fecha a seleção/paleta abertas).
 */
import type { MouseEvent } from 'react';
import type { PageViewport } from '../../../core/pdf/engine';
import type { EditOp, Pt } from '../../../core/edit/ops';
import type { ViewerCtx } from '../../types';
import FormLayer from './FormLayer';
import ItemsLayer, { newItemKey } from './ItemsLayer';
import StampPalette from './StampPalette';
import { useFillSign, type PaletteItem } from './store';
import { rectAt, textSizePt, hojeBR } from './geom';

const GLYPH_PT = 14, TEXT_PT = 12;

export default function FillSignOverlay({ ctx, pageIndex, viewport }: { ctx: ViewerCtx; pageIndex: number; viewport: PageViewport }) {
  const { palette, selected, editing, set } = useFillSign();
  const mine = palette?.pageIndex === pageIndex ? palette : null;

  const tap = (e: MouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (palette || selected || editing) { set({ palette: null, selected: null, editing: null }); return; }
    const r = e.currentTarget.getBoundingClientRect();
    const at: Pt = [e.clientX - r.left, e.clientY - r.top];
    const [px, py] = viewport.convertToPdfPoint(at[0], at[1]);
    set({ palette: { pageIndex, at, pdfAt: [px, py] } });
  };

  const pick = (id: PaletteItem) => {
    if (!mine) return;
    set({ palette: null });
    if (id === 'signature' || id === 'initials') { set({ sign: { kind: id, pageIndex, pdfAt: mine.pdfAt } }); return; }
    const opId = crypto.randomUUID();
    let op: EditOp;
    if (id === 'text') {
      // Texto livre: a op freeText do modo Comentar (anotação FreeText com /AP, editável depois em outros leitores).
      const [w, h] = textSizePt('Texto livre', TEXT_PT);
      op = { id: opId, pageIndex, kind: 'freeText', text: '', size: TEXT_PT, color: [0, 0, 0], rect: rectAt(viewport, mine.at, w + 4, h + 4, 'left'), author: ctx.settings.author };
    } else if (id === 'date') {
      const text = hojeBR();
      const [w, h] = textSizePt(text, TEXT_PT);
      op = { id: opId, pageIndex, kind: 'stamp', glyph: 'date', text, rect: rectAt(viewport, mine.at, w, h, 'left') };
    } else {
      op = { id: opId, pageIndex, kind: 'stamp', glyph: id, rect: rectAt(viewport, mine.at, id === 'line' ? GLYPH_PT * 3 : GLYPH_PT, GLYPH_PT) };
    }
    if (id === 'text') ctx.push(op, { coalesce: newItemKey(opId) }); else ctx.push(op);   // D69/D70: criar + digitar = 1 passo
    set({ selected: opId, editing: id === 'text' ? opId : null });
  };

  return (
    <div className="pointer-events-auto absolute inset-0" onClick={tap}>
      <FormLayer ctx={ctx} pageIndex={pageIndex} viewport={viewport} />
      <ItemsLayer ctx={ctx} pageIndex={pageIndex} viewport={viewport} />
      {mine && <StampPalette at={mine.at} pageSize={[viewport.width, viewport.height]} onPick={pick} onClose={() => set({ palette: null })} />}
    </div>
  );
}
