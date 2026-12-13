/**
 * Rolagem, zoom, gestos, virtualização e página atual.
 * - Zoom 0,5×–5× sobre a largura "ajustada" da página. Pinça (2 dedos) aplica `transform: scale` no conteúdo
 *   durante o gesto e só no fim troca o zoom de verdade, mantendo sob os dedos o mesmo ponto da página.
 * - Toque duplo alterna 1× e 2,5× no ponto tocado; Ctrl+roda (e pinça do touchpad) no desktop.
 * - Contínuo: só as páginas perto da tela ficam "visíveis" (IntersectionObserver); as outras são caixas vazias.
 * - Página única: só a página atual existe; deslizar para o lado troca de página (modo Ler).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { db } from '../core/db';
import type { PDFDocumentProxy, PageViewport } from '../core/pdf/engine';
import type { Pt } from '../core/edit/ops';
import type { PageHandle } from './types';

export type ViewMode = 'continuous' | 'single';
export const ZOOM_MIN = 0.5, ZOOM_MAX = 5;
const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
const PAD = 16;   // margem lateral total do conteúdo (px)

/**
 * G14: teto de memória de canvas somando as páginas montadas. Cada página visível tem um canvas e, durante o
 * redesenho (zoom), o novo convive com o antigo: por isso o orçamento por página é TOTAL / (2 × montadas).
 * 48 Mpx ≈ 192 MB RGBA no pior caso (D53); por página nunca passa de 16 Mpx.
 */
export const TOTAL_CANVAS_PIXELS = 48e6, PAGE_CANVAS_PIXELS = 16e6;
export function pagePixelBudget(mounted: number): number {
  const n = Number.isFinite(mounted) && mounted > 1 ? Math.floor(mounted) : 1;
  return Math.min(PAGE_CANVAS_PIXELS, Math.floor(TOTAL_CANVAS_PIXELS / (2 * n)));
}
/**
 * Redesenhar com o orçamento novo? Sim se o canvas atual passou do orçamento (mais páginas na tela) ou se ele foi
 * limitado pelo orçamento (ficou menos nítido) e agora sobra bem mais (M-6: menos páginas na tela = volta a nitidez).
 * As folgas (5% e 1,5×) evitam redesenhar a cada página que entra ou sai durante a rolagem.
 */
export function needsRedraw(drawnPixels: number, budget: number, limited: boolean): boolean {
  if (!(drawnPixels > 0) || !(budget > 0)) return false;
  return drawnPixels > budget * 1.05 || (limited && budget >= drawnPixels * 1.5);
}
/** Densidade (pixels do canvas por px CSS) que cabe no orçamento: no máximo a do PC; menor = um pouco menos nítido. */
export function canvasDpr(cssW: number, cssH: number, deviceDpr: number, budget: number): number {
  const dev = Number.isFinite(deviceDpr) && deviceDpr > 0 ? deviceDpr : 1;
  const area = cssW * cssH;
  if (!(Number.isFinite(area) && area > 0) || !(budget > 0)) return Math.min(dev, 1);
  return Math.min(dev, Math.sqrt(budget / area));
}

interface Anchor { i: number; rx: number; ry: number; fx: number; fy: number }
export interface ViewportOpts {
  ratios: number[];            // altura/largura de cada página
  viewMode: ViewMode;
  /** toque duplo e deslizar entre páginas (modo Ler); a pinça vale sempre */
  gestures: boolean;
  onDoubleTap?(): void;
}

export function useViewport(docId: string, pdf: PDFDocumentProxy | null, o: ViewportOpts) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const pages = useRef(new Map<number, { el: HTMLDivElement; vp: PageViewport | null }>());
  const [zoom, setZoom] = useState(1);
  const [box, setBox] = useState({ w: window.innerWidth, h: window.innerHeight });
  const [visible, setVisible] = useState<Set<number>>(new Set([0, 1]));
  const [current, setCurrent] = useState(0);
  const numPages = pdf?.numPages ?? 0;
  const single = o.viewMode === 'single';

  /* largura de cada página: contínuo = ajustar à largura; página única = página inteira na tela */
  const fitW = Math.min(box.w - PAD, 1000);
  const fitSingle = Math.min(fitW, (box.h - PAD) / (o.ratios[current] || 1.414));
  const width = Math.max(120, Math.round((single ? fitSingle : fitW) * zoom));

  /* refs para os ouvintes nativos (sem recriar a cada render) */
  const st = useRef({ zoom, current, single, numPages, gestures: o.gestures, onDoubleTap: o.onDoubleTap });
  st.current = { zoom, current, single, numPages, gestures: o.gestures, onDoubleTap: o.onDoubleTap };

  /* tamanho do rolador */
  useEffect(() => {
    const sc = scroller.current; if (!sc) return;
    const ro = new ResizeObserver(() => setBox({ w: sc.clientWidth || window.innerWidth, h: sc.clientHeight || window.innerHeight }));
    ro.observe(sc);
    return () => ro.disconnect();
  }, [pdf]);

  const register = useCallback((i: number, el: HTMLDivElement | null, vp: PageViewport | null) => {
    if (el) pages.current.set(i, { el, vp }); else pages.current.delete(i);
  }, []);

  const pageEl = (i: number) => scroller.current?.querySelector<HTMLElement>(`[data-page="${i}"]`) ?? null;
  /** posição do elemento dentro do conteúdo rolável (sem depender de offsetParent) */
  const posIn = (el: HTMLElement) => {
    const sc = scroller.current!, r = el.getBoundingClientRect(), s = sc.getBoundingClientRect();
    return { left: r.left - s.left + sc.scrollLeft, top: r.top - s.top + sc.scrollTop, w: r.width, h: r.height };
  };

  /* ---------- zoom com ponto focal ---------- */
  const anchor = useRef<Anchor | null>(null);
  const captureAnchor = (cx: number, cy: number): Anchor | null => {
    const sc = scroller.current; if (!sc) return null;
    const s = sc.getBoundingClientRect();
    let best: Anchor | null = null, bestD = Infinity;
    for (const el of sc.querySelectorAll<HTMLElement>('[data-page]')) {
      const r = el.getBoundingClientRect();
      if (r.bottom < s.top - 2000 || r.top > s.bottom + 2000) continue;
      const d = cy < r.top ? r.top - cy : cy > r.bottom ? cy - r.bottom : 0;
      if (d < bestD) { bestD = d; best = { i: Number(el.dataset.page), rx: (cx - r.left) / r.width, ry: (cy - r.top) / r.height, fx: cx - s.left, fy: cy - s.top }; }
      if (d === 0) break;
    }
    return best;
  };
  const applyAnchor = (a: Anchor) => {
    const sc = scroller.current, el = pageEl(a.i); if (!sc || !el) return;
    const p = posIn(el);
    sc.scrollLeft = p.left + a.rx * p.w - a.fx;
    sc.scrollTop = p.top + a.ry * p.h - a.fy;
  };
  /** Troca o zoom mantendo o ponto (cx, cy) da tela parado. Sem ponto: o centro. */
  const zoomAt = useCallback((z: number, cx?: number, cy?: number) => {
    const sc = scroller.current; if (!sc) return;
    const nz = clampZoom(z);
    const s = sc.getBoundingClientRect();
    const a = captureAnchor(cx ?? s.left + s.width / 2, cy ?? s.top + s.height / 2);
    if (Math.abs(nz - st.current.zoom) < 0.001) { if (a) applyAnchor(a); return; }
    anchor.current = a;
    setZoom(nz);
  }, []);
  useLayoutEffect(() => {
    const a = anchor.current; if (!a) return;
    anchor.current = null; applyAnchor(a);
  }, [width]);

  /* ---------- gestos: pinça, toque duplo, deslizar (touch), Ctrl+roda ---------- */
  useEffect(() => {
    const sc = scroller.current; if (!sc || !pdf) return;
    let pinch: { d0: number; cx0: number; cy0: number; s: number; cx: number; cy: number } | null = null;
    let pinched = false;                         // houve pinça nesta sequência de toques
    let start: { x: number; y: number; t: number } | null = null;
    let lastTap: { x: number; y: number; t: number } | null = null;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const mid = (t: TouchList) => [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2];
    const setTransform = (v: string, origin?: string) => {
      const c = content.current; if (!c) return;
      c.style.transform = v; if (origin !== undefined) c.style.transformOrigin = origin;
      c.style.willChange = v ? 'transform' : '';
    };

    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 1) { start = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: e.timeStamp }; pinched = false; }
      if (e.touches.length === 2) {
        const c = content.current; if (!c) return;
        const [cx, cy] = mid(e.touches); const r = c.getBoundingClientRect();
        pinch = { d0: Math.max(10, dist(e.touches)), cx0: cx, cy0: cy, s: 1, cx, cy };
        pinched = true; start = null;
        setTransform('', `${cx - r.left}px ${cy - r.top}px`);
      }
    };
    const onMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length < 2) return;
      if (e.cancelable) e.preventDefault();
      const z0 = st.current.zoom;
      pinch.s = clampZoom((z0 * dist(e.touches)) / pinch.d0) / z0;
      [pinch.cx, pinch.cy] = mid(e.touches);
      setTransform(`translate(${pinch.cx - pinch.cx0}px, ${pinch.cy - pinch.cy0}px) scale(${pinch.s})`);
    };
    const endPinch = () => {
      if (!pinch) return;
      const p = pinch; pinch = null;
      const a = captureAnchor(p.cx, p.cy);           // ponto da página sob os dedos, ainda com o transform
      setTransform('');
      const nz = clampZoom(st.current.zoom * p.s);
      if (Math.abs(nz - st.current.zoom) < 0.001) { if (a) applyAnchor(a); return; }
      anchor.current = a; setZoom(nz);
    };
    const onEnd = (e: TouchEvent) => {
      if (pinch && e.touches.length < 2) endPinch();
      if (e.touches.length || pinched || !start || e.changedTouches.length !== 1) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - start.x, dy = t.clientY - start.y, dt = e.timeStamp - start.t;
      start = null;
      if (!st.current.gestures) return;
      // deslizar na página única (só quando a página cabe na largura: senão é rolagem horizontal)
      if (st.current.single && Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy) && dt < 600 && sc.scrollWidth <= sc.clientWidth + 1) {
        const next = st.current.current + (dx < 0 ? 1 : -1);
        if (next >= 0 && next < st.current.numPages) goTo(next);
        lastTap = null; return;
      }
      if (Math.hypot(dx, dy) > 10 || dt > 300) { lastTap = null; return; }
      if (lastTap && e.timeStamp - lastTap.t < 320 && Math.hypot(t.clientX - lastTap.x, t.clientY - lastTap.y) < 40) {
        lastTap = null;
        if (e.cancelable) e.preventDefault();       // sem o 2º clique sintético
        st.current.onDoubleTap?.();
        zoomAt(st.current.zoom < 1.5 ? 2.5 : 1, t.clientX, t.clientY);
      } else lastTap = { x: t.clientX, y: t.clientY, t: e.timeStamp };
    };
    const onCancel = () => { if (pinch) endPinch(); start = null; };
    let wheelAcc = 1, wheelRaf = 0, wheelAt: [number, number] = [0, 0];
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      wheelAcc *= Math.exp(-e.deltaY * 0.01); wheelAt = [e.clientX, e.clientY];
      if (!wheelRaf) wheelRaf = requestAnimationFrame(() => { wheelRaf = 0; const f = wheelAcc; wheelAcc = 1; zoomAt(st.current.zoom * f, ...wheelAt); });
    };
    const onDbl = (e: MouseEvent) => { if (st.current.gestures) { st.current.onDoubleTap?.(); zoomAt(st.current.zoom < 1.5 ? 2.5 : 1, e.clientX, e.clientY); } };

    sc.addEventListener('touchstart', onStart, { passive: true });
    sc.addEventListener('touchmove', onMove, { passive: false });
    sc.addEventListener('touchend', onEnd, { passive: false });
    sc.addEventListener('touchcancel', onCancel);
    sc.addEventListener('wheel', onWheel, { passive: false });
    sc.addEventListener('dblclick', onDbl);
    return () => {
      sc.removeEventListener('touchstart', onStart); sc.removeEventListener('touchmove', onMove);
      sc.removeEventListener('touchend', onEnd); sc.removeEventListener('touchcancel', onCancel);
      sc.removeEventListener('wheel', onWheel); sc.removeEventListener('dblclick', onDbl);
      cancelAnimationFrame(wheelRaf); setTransform('');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdf, zoomAt]);

  /* ---------- virtualização ---------- */
  useEffect(() => {
    if (!pdf || !scroller.current) return;
    if (single) { setVisible(new Set([current])); return; }
    const io = new IntersectionObserver(entries => {
      setVisible(prev => {
        const next = new Set(prev);
        for (const e of entries) { const i = Number((e.target as HTMLElement).dataset.page); if (e.isIntersecting) next.add(i); else next.delete(i); }
        return next;
      });
    }, { root: scroller.current, rootMargin: '100% 0px' });
    scroller.current.querySelectorAll('[data-page]').forEach(el => io.observe(el));
    return () => io.disconnect();
  }, [pdf, width, single, single ? current : -1, numPages]);

  /* ---------- página atual (contínuo) e última página lida ---------- */
  const armed = useRef(false);
  useEffect(() => {
    const sc = scroller.current; if (!sc || !pdf || single) return;
    let raf = 0;
    const onScroll = (ev?: Event) => {
      if (ev) armed.current = true;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const els = sc.querySelectorAll<HTMLElement>('[data-page]');
        const mid = sc.scrollTop + sc.clientHeight / 2;
        let lo = 0, hi = els.length - 1;                // busca binária: a lista é ordenada por offsetTop
        while (lo < hi) { const m = (lo + hi) >> 1; const el = els[m]; if (el.offsetTop + el.offsetHeight < mid) lo = m + 1; else hi = m; }
        if (els[lo]) setCurrent(Number(els[lo].dataset.page));
      });
    };
    sc.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => { sc.removeEventListener('scroll', onScroll); cancelAnimationFrame(raf); };
  }, [pdf, single, width]);
  useEffect(() => {
    if (!pdf || !armed.current) return;   // só grava depois de o leitor (ou a restauração) mexer na posição
    const t = window.setTimeout(() => { db.documents.update(docId, { lastPage: current }).catch(() => undefined); }, 600);
    return () => clearTimeout(t);
  }, [current, docId, pdf]);

  /* ---------- ir para página / ponto ---------- */
  const pending = useRef<{ i: number; at?: Pt } | null>(null);
  const scrollTo = useCallback(async (i: number, at?: Pt) => {
    const sc = scroller.current, el = pageEl(i); if (!sc || !el) return false;
    const p = posIn(el);
    sc.scrollTop = p.top - 8;
    if (!at) { if (st.current.single) sc.scrollLeft = 0; return true; }
    let vp = pages.current.get(i)?.vp ?? null;
    if (!vp && pdf) {                                    // página ainda não desenhada: calcula o viewport
      try { const pg = await pdf.getPage(i + 1); vp = pg.getViewport({ scale: p.w / pg.getViewport({ scale: 1 }).width }); } catch { vp = null; }
    }
    if (!vp) return true;
    const [x, y] = vp.convertToViewportPoint(at[0], at[1]);
    const q = posIn(el);
    sc.scrollTop = q.top + y - sc.clientHeight / 3;
    sc.scrollLeft = Math.max(0, q.left + x - sc.clientWidth / 2);
    return true;
  }, [pdf]);
  /** Vai para a página i (0-based); com `at` (ponto do PDF), rola até esse ponto. */
  const goTo = useCallback((i: number, at?: Pt) => {
    const n = st.current.numPages; if (!n) return;
    armed.current = true;
    const k = Math.min(n - 1, Math.max(0, Math.round(i)));
    if (st.current.single) { pending.current = { i: k, at }; setCurrent(k); if (k === st.current.current) { pending.current = null; void scrollTo(k, at); } return; }
    void scrollTo(k, at);
  }, [scrollTo]);
  useLayoutEffect(() => {
    const p = pending.current; if (!p || !single || p.i !== current) return;
    pending.current = null; void scrollTo(p.i, p.at);
  }, [current, single, scrollTo]);

  /* ao trocar contínuo ↔ página única, fica na mesma página */
  const prevMode = useRef(o.viewMode);
  useEffect(() => {
    if (prevMode.current === o.viewMode) return;
    prevMode.current = o.viewMode;
    const i = st.current.current;
    requestAnimationFrame(() => (single ? scrollTo(i) : goTo(i)));
  }, [o.viewMode, single, goTo, scrollTo]);

  const page = useCallback((i: number): PageHandle | undefined => {
    const p = pages.current.get(i);
    return p && p.vp ? { el: p.el, viewport: p.vp } : undefined;
  }, []);
  const visiblePages = useCallback(() => [...pages.current].filter(([, p]) => p.vp).map(([i]) => i).sort((a, b) => a - b), []);

  return { scroller, content, register, zoom, zoomAt, vw: box.w, width, visible, current, goTo, page, visiblePages };
}
