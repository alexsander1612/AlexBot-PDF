/**
 * Uma página do visualizador.
 *
 * Camadas (de baixo para cima; D4 da ata 1):
 *   z-0  canvas (dentro de um host que leva o filtro do modo noturno: o filtro é SÓ no canvas)
 *   z-1  OpsLayer: previews das ops pendentes de todos os modos (pointer-events: none)
 *   z-2  textLayer do pdf.js (seleção de texto; z-index vem de styles/index.css)
 *   z-3  links seguros (só no modo Ler; botões próprios, nada do PDF é executado)
 *   z-4  PageOverlay do modo ativo, dentro de um invólucro com pointer-events: none HERDADO.
 *        O modo que precisa captar toque põe `pointer-events-auto` no elemento que capta.
 *
 * Memória: o canvas é criado a cada desenho e trocado só quando o novo fica pronto (sem piscar no zoom);
 * o antigo é zerado (width = 0) na hora. Fora da tela, canvas e camada de texto são descartados e o
 * pdf.js libera os recursos da página (page.cleanup()). Teto do canvas: 16 megapixels.
 */
import { memo, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { TextLayer, AnnotationMode, PDFDocumentProxy, PageViewport } from '../core/pdf/engine';
import { extractLinks, PageLink } from '../core/pdf/links';
import { pdfRectToLocalBox } from '../core/pdf/coords';
import type { EditOp } from '../core/edit/ops';
import type { ViewerCtx, ViewerMode } from './types';
import OpsLayer from './OpsLayer';
import { canvasDpr, needsRedraw, PAGE_CANVAS_PIXELS } from './useViewport';

export const MAX_CANVAS_PIXELS = PAGE_CANVAS_PIXELS;
export const NIGHT_FILTER = 'invert(1) hue-rotate(180deg)';

export interface PageViewProps {
  pdf: PDFDocumentProxy; index: number; width: number; ratio: number; visible: boolean;
  ops: EditOp[]; mode: ViewerMode; ctx: ViewerCtx | null;
  register: (i: number, el: HTMLDivElement | null, vp: PageViewport | null) => void;
  night: boolean;
  /** clique num link (só passado no modo Ler) */
  onLink?: (link: PageLink) => void;
  /** G14: pixels de canvas que esta página pode usar (pagePixelBudget das páginas montadas) */
  pixelBudget?: number;
}

const free = (c: Element) => { if (c instanceof HTMLCanvasElement) { c.width = 0; c.height = 0; } c.remove(); };

function PageView({ pdf, index, width, ratio, visible, ops, mode, ctx, register, night, onLink, pixelBudget = MAX_CANVAS_PIXELS }: PageViewProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvasHost = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [vp, setVp] = useState<PageViewport | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [links, setLinks] = useState<PageLink[] | null>(null);
  const drawn = useRef(false);
  /* G14: o orçamento entra pela ref (mudar o número de páginas montadas não redesenha todas); só redesenha quando o
     canvas atual passou do orçamento novo (mais páginas na tela = menos memória para cada uma). */
  const budget = useRef(pixelBudget); budget.current = pixelBudget;
  const drawnPixels = useRef(0);
  const limited = useRef(false);   // o último desenho ficou abaixo da nitidez do PC por causa do orçamento
  useEffect(() => { if (visible && needsRedraw(drawnPixels.current, pixelBudget, limited.current)) setRetry(r => r + 1); }, [pixelBudget, visible]);

  /* desenha quando visível (e redesenha no zoom) */
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let task: { cancel(): void; promise: Promise<void> } | null = null;
    let text: TextLayer | null = null;
    let fresh: HTMLCanvasElement | null = null;
    setFailed(false);
    (async () => {
      try {
        const page = await pdf.getPage(index + 1);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: width / base.width });
        if (cancelled) return;
        const dpr = canvasDpr(viewport.width, viewport.height, window.devicePixelRatio || 1, Math.min(budget.current, MAX_CANVAS_PIXELS));
        const fullDpr = canvasDpr(viewport.width, viewport.height, window.devicePixelRatio || 1, MAX_CANVAS_PIXELS);
        const isLimited = dpr < fullDpr - 1e-6;
        fresh = document.createElement('canvas');
        fresh.width = Math.max(1, Math.floor(viewport.width * dpr)); fresh.height = Math.max(1, Math.floor(viewport.height * dpr));
        fresh.className = 'absolute inset-0 h-full w-full';
        fresh.setAttribute('aria-hidden', 'true');
        const c2d = fresh.getContext('2d', { alpha: false });
        if (!c2d) throw new Error('sem memória para o canvas');
        task = page.render({ canvasContext: c2d, viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined, annotationMode: AnnotationMode.ENABLE });
        await task.promise;
        if (cancelled) return;
        const host = canvasHost.current!;
        [...host.children].forEach(free);
        drawnPixels.current = fresh.width * fresh.height;
        limited.current = isLimited;
        host.appendChild(fresh); fresh = null;
        drawn.current = true;
        setVp(viewport); register(index, box.current, viewport);
        // camada de texto: se falhar, a página continua visível (só não dá para selecionar)
        try {
          const tl = textRef.current!;
          tl.replaceChildren();
          tl.style.setProperty('--scale-factor', String(viewport.scale));
          text = new TextLayer({ textContentSource: page.streamTextContent(), container: tl, viewport });
          await text.render();
        } catch (e) { if ((e as Error)?.name !== 'AbortException' && !cancelled) console.warn('textLayer', index, e); }
      } catch (e) {
        const name = (e as Error)?.name;
        if (name !== 'RenderingCancelledException' && !cancelled) { console.warn('página', index + 1, e); setFailed(true); }
      } finally {
        if (fresh) free(fresh);
      }
    })();
    return () => { cancelled = true; task?.cancel(); text?.cancel(); };
  }, [pdf, index, width, visible, register, retry]);

  /* saiu da tela: devolve a memória */
  useEffect(() => {
    if (visible || !drawn.current) return;
    drawn.current = false; drawnPixels.current = 0;
    setVp(null); register(index, box.current, null);
    if (canvasHost.current) [...canvasHost.current.children].forEach(free);
    textRef.current?.replaceChildren();
    let alive = true;
    pdf.getPage(index + 1).then(p => { if (alive) p.cleanup(); }).catch(() => undefined);
    return () => { alive = false; };
  }, [visible, pdf, index, register]);
  useEffect(() => () => register(index, null, null), [index, register]);

  /* links da página (uma vez por documento; só no modo Ler) */
  useEffect(() => {
    if (!visible || !onLink || links) return;
    let alive = true;
    pdf.getPage(index + 1).then(p => p.getAnnotations({ intent: 'display' })).then(a => { if (alive) setLinks(extractLinks(a)); }).catch(() => { if (alive) setLinks([]); });
    return () => { alive = false; };
  }, [visible, onLink, links, pdf, index]);

  const Overlay = mode.PageOverlay;
  const height = vp ? vp.height : width * ratio;
  return (
    <div ref={box} data-page={index} className="pdf-paper relative mx-auto shadow-page" style={{ width, height }}>
      <div ref={canvasHost} className="pdf-paper absolute inset-0 z-0 overflow-hidden" style={night ? { filter: NIGHT_FILTER } : undefined} />
      {vp && <OpsLayer ops={ops} viewport={vp} />}
      {visible && <div ref={textRef} className={clsx('textLayer', !mode.textSelectable && 'pointer-events-none select-none')} />}
      {vp && onLink && links && links.length > 0 && (
        <div className="absolute inset-0 z-[3]" style={{ pointerEvents: 'none' }}>
          {links.map(l => (
            <button key={l.id} type="button" className="absolute rounded-sm focus-visible:bg-accent/20" style={{ ...pdfRectToLocalBox(l.rect, vp), pointerEvents: 'auto' }}
              aria-label={l.action.kind === 'url' ? 'Link externo' : 'Link para outra parte do documento'}
              onClick={e => { e.stopPropagation(); onLink(l); }} />
          ))}
        </div>
      )}
      {vp && Overlay && ctx && (
        <div className="absolute inset-0 z-[4]" style={{ pointerEvents: 'none' }}>
          <Overlay ctx={ctx} pageIndex={index} viewport={vp} />
        </div>
      )}
      {failed && (
        <div className="pdf-paper-muted absolute inset-0 z-[5] flex flex-col items-center justify-center gap-3 p-4 text-center text-sm">
          Não foi possível mostrar esta página.
          <button type="button" className="h-12 rounded-md px-4 font-semibold underline" onClick={e => { e.stopPropagation(); setRetry(r => r + 1); }}>Tentar de novo</button>
        </div>
      )}
      <span className="sr-only">Página {index + 1}</span>
    </div>
  );
}

/** Memo: as páginas fora da tela recebem ctx = null e props estáveis, e não re-renderizam a cada rolagem. */
export default memo(PageView);
