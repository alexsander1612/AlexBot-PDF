/** Realce da frase que está sendo lida (composto no PageOverlay do modo Ler; nunca capta toque). */
import type { ViewerCtx } from '../types';
import type { PageViewport } from '../../core/pdf/engine';
import { pdfRectToLocalBox } from '../../core/pdf/coords';
import { useTts } from './store';

export default function TtsHighlight({ ctx, pageIndex, viewport }: { ctx: ViewerCtx; pageIndex: number; viewport: PageViewport }) {
  const cur = useTts(s => (s.open && s.pdf === ctx.pdf ? s.ps?.current ?? null : null));
  if (!cur || cur.pageIndex !== pageIndex || !cur.rects?.length) return null;
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      {cur.rects.map((r, j) => (
        <div key={j} className="absolute rounded-sm bg-accent/25 ring-1 ring-accent/60" style={pdfRectToLocalBox(r, viewport)} />
      ))}
    </div>
  );
}
