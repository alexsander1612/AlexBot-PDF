/** Realce dos resultados da busca numa página (PageOverlay do modo Ler; nunca capta toque). */
import type { ViewerCtx } from '../../types';
import type { PageViewport } from '../../../core/pdf/engine';
import { pdfRectToLocalBox } from '../../../core/pdf/coords';
import { useRead } from './store';

export default function SearchHighlights({ ctx, pageIndex, viewport }: { ctx: ViewerCtx; pageIndex: number; viewport: PageViewport }) {
  const hits = useRead(s => s.hits);
  const active = useRead(s => s.active);
  const pdf = useRead(s => s.pdf);
  if (!hits.length || pdf !== ctx.pdf) return null;
  const mine: { k: number; rects: number[][] }[] = [];
  hits.forEach((h, k) => { if (h.pageIndex === pageIndex) mine.push({ k, rects: h.rects }); });
  if (!mine.length) return null;
  return (
    <div className="absolute inset-0" aria-hidden>
      {mine.map(({ k, rects }) => rects.map((r, j) => (
        <div key={`${k}-${j}`} className={k === active ? 'absolute rounded-sm bg-accent/40 ring-2 ring-accent' : 'absolute rounded-sm bg-warning/30'}
          style={pdfRectToLocalBox(r as [number, number, number, number], viewport)} />
      )))}
    </div>
  );
}
