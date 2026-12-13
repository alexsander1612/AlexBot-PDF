/** Grade de miniaturas (S08): toque vai para a página. As miniaturas são geradas em segundo plano, só as que aparecem. */
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import type { ViewerCtx } from '../../types';
import type { PDFDocumentProxy } from '../../../core/pdf/engine';
import { cachedThumb, thumbFor } from '../../../core/pdf/thumbs';

const THUMB_W = 200;   // px desenhados (exibidos a ~100 px: nítido em tela de alta densidade)

const Thumb = memo(function Thumb({ pdf, index, current, root, onPick }: { pdf: PDFDocumentProxy; index: number; current: boolean; root: HTMLElement | null; onPick(i: number): void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [src, setSrc] = useState(() => cachedThumb(pdf, index, THUMB_W));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (src || failed || !ref.current) return;
    let ac: AbortController | null = null;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting && !ac) {
        ac = new AbortController();
        thumbFor(pdf, index, THUMB_W, ac.signal).then(setSrc, err => { if ((err as Error)?.name !== 'AbortError') setFailed(true); });
      } else if (!e.isIntersecting && ac) { ac.abort(); ac = null; }
    }, { root, rootMargin: '200px 0px' });
    io.observe(ref.current);
    return () => { io.disconnect(); ac?.abort(); };
  }, [pdf, index, src, failed, root]);
  return (
    <button ref={ref} type="button" onClick={() => onPick(index)} aria-current={current ? 'page' : undefined} aria-label={`Página ${index + 1}`}
      className="flex flex-col items-center gap-1 rounded-md p-1 focus-visible:outline-2">
      <span className={clsx('pdf-paper flex aspect-[1/1.414] w-full items-center justify-center overflow-hidden rounded-paper shadow-paper', current && 'ring-2 ring-accent ring-offset-2 ring-offset-bg', !src && !failed && 'motion-safe:animate-pulse')}>
        {src && <img src={src} alt="" className="h-full w-full object-contain" />}
        {failed && <span className="pdf-paper-muted text-xs">Sem prévia</span>}
      </span>
      <span className={clsx('text-xs tabular-nums', current ? 'font-semibold text-accent' : 'text-text-muted')}>{index + 1}</span>
    </button>
  );
});

export default function ThumbsPanel({ ctx, onPick }: { ctx: ViewerCtx; onPick(i: number): void }) {
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const pickRef = useRef(onPick); pickRef.current = onPick;
  const pick = useCallback((i: number) => pickRef.current(i), []);   // estável: as miniaturas não re-renderizam
  const n = ctx.pdf.numPages;
  /* abre já mostrando a página atual */
  useEffect(() => {
    if (!root) return;
    root.querySelector<HTMLElement>(`[aria-current="page"]`)?.scrollIntoView({ block: 'center' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root]);
  return (
    <div ref={setRoot} className="min-h-0 flex-1 overflow-auto p-3">
      <div className="grid grid-cols-3 gap-2">
        {root && Array.from({ length: n }, (_, i) => <Thumb key={i} pdf={ctx.pdf} index={i} current={i === ctx.current} root={root} onPick={pick} />)}
      </div>
    </div>
  );
}
