/**
 * Busca no documento (S07): botão na barra superior e, aberta, uma barra própria por cima dela.
 * Sem acento e sem maiúsculas; contador "3 de 12"; anterior/próximo (Enter / Shift+Enter);
 * realce nas páginas pelo SearchHighlights (PageOverlay do modo Ler); aviso de PDF sem texto.
 */
import clsx from 'clsx';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ChevronDown, ChevronUp, Search, ScanText, X } from 'lucide-react';
import type { ViewerCtx } from '../../types';
import { IconButton } from '../../../ui/primitives';
import { searchDocument, type SearchHit } from '../../../core/pdf/search';
import { useRead } from './store';

const topOf = (h: SearchHit): [number, number] => {
  const r = h.rects[0]; return r ? [r[0], r[3]] : [0, 0];
};

export default function SearchPanel({ ctx }: { ctx: ViewerCtx }) {
  const s = useRead();
  const input = useRef<HTMLInputElement>(null);
  const ctxRef = useRef(ctx); ctxRef.current = ctx;

  /* resultados de outro documento (ou de antes de salvar) não valem mais */
  useEffect(() => { if (useRead.getState().pdf && useRead.getState().pdf !== ctx.pdf) useRead.getState().resetSearch(useRead.getState().searchOpen); }, [ctx.pdf]);
  /* ao sair do modo Ler, a busca fecha */
  useEffect(() => () => useRead.getState().resetSearch(false), []);
  useEffect(() => { if (s.searchOpen) input.current?.focus(); }, [s.searchOpen]);

  /* busca com espera de 250 ms entre teclas; cancela a anterior */
  useEffect(() => {
    if (!s.searchOpen) return;
    const q = s.query.trim();
    const st = useRead.getState();
    if (!q) { st.set({ hits: [], active: -1, status: 'idle', noText: false, pdf: ctx.pdf }); return; }
    const ac = new AbortController();
    const startPage = ctxRef.current.current;
    const pick = (hits: SearchHit[], final: boolean) => {
      if (useRead.getState().active !== -1 || !hits.length) return;
      const k = hits.findIndex(h => h.pageIndex >= startPage);
      if (k < 0 && !final) return;
      const a = k >= 0 ? k : 0;
      useRead.getState().set({ active: a });
      ctxRef.current.goTo(hits[a].pageIndex, topOf(hits[a]));
    };
    const t = setTimeout(async () => {
      st.set({ status: 'searching', hits: [], active: -1, noText: false, pdf: ctx.pdf, progress: { done: 0, total: ctx.pdf.numPages } });
      try {
        const r = await searchDocument(ctx.pdf, q, {
          signal: ac.signal,
          onProgress: p => { useRead.getState().set({ hits: p.hits, progress: { done: p.done, total: p.total } }); pick(p.hits, false); },
        });
        useRead.getState().set({ hits: r.hits, status: 'done', noText: r.noText });
        pick(r.hits, true);
      } catch (e) {
        if ((e as Error)?.name !== 'AbortError') useRead.getState().set({ status: 'error' });
      }
    }, 250);
    return () => { clearTimeout(t); ac.abort(); };
  }, [s.query, s.searchOpen, ctx.pdf]);

  const go = (dir: 1 | -1) => {
    const { hits, active } = useRead.getState(); if (!hits.length) return;
    const k = ((active < 0 ? (dir === 1 ? -1 : 0) : active) + dir + hits.length) % hits.length;
    useRead.getState().set({ active: k });
    ctx.goTo(hits[k].pageIndex, topOf(hits[k]));
  };

  const status = s.status === 'error' ? 'Erro na busca'
    : !s.query.trim() ? ''
    : s.hits.length ? `${s.active + 1 > 0 ? s.active + 1 : '–'} de ${s.hits.length}${s.status === 'searching' ? '+' : ''}`
    : s.status === 'searching' ? 'Buscando…' : s.status === 'done' ? 'Nenhum resultado' : '';

  const bar = s.searchOpen && createPortal(
    <div className="fixed inset-x-0 top-0 z-40 bg-bg pt-[env(safe-area-inset-top)] text-text shadow-card" role="search">
      <div className="flex min-h-appbar flex-wrap items-center gap-x-1 px-1 py-1">
        <IconButton label="Fechar a busca" onClick={() => s.resetSearch(false)}><ArrowLeft className="h-5 w-5" /></IconButton>
        <input ref={input} type="search" enterKeyHint="search" placeholder="Buscar no documento" aria-label="Buscar no documento"
          value={s.query} onChange={e => s.set({ query: e.target.value })}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? -1 : 1); } if (e.key === 'Escape') s.resetSearch(false); }}
          className="h-12 min-w-0 flex-1 bg-transparent px-2 text-base outline-none placeholder:text-text-muted focus-visible:outline-none [&::-webkit-search-cancel-button]:appearance-none" />
        {s.query && <IconButton label="Limpar" onClick={() => { s.set({ query: '' }); input.current?.focus(); }}><X className="h-5 w-5" /></IconButton>}
        <span className={clsx('order-last w-full pb-1 pl-14 text-xs tabular-nums text-text-muted sm:order-none sm:w-auto sm:min-w-[64px] sm:pb-0 sm:pl-0 sm:text-right sm:text-sm', !status && 'hidden sm:inline')} aria-live="polite">{status}</span>
        <IconButton label="Resultado anterior" disabled={!s.hits.length} onClick={() => go(-1)}><ChevronUp className="h-5 w-5" /></IconButton>
        <IconButton label="Próximo resultado" disabled={!s.hits.length} onClick={() => go(1)}><ChevronDown className="h-5 w-5" /></IconButton>
      </div>
      {s.status === 'searching' && s.progress.total > 8 && (
        <div role="progressbar" aria-label="Progresso da busca" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((100 * s.progress.done) / s.progress.total)}
          className="h-0.5 bg-surface-2"><div className="h-full bg-accent" style={{ width: `${(100 * s.progress.done) / s.progress.total}%` }} /></div>
      )}
      {s.noText && (
        <div className="flex items-start gap-3 border-t border-border px-4 py-3 text-sm text-text-muted">
          <ScanText className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
          <span>Este PDF não tem texto pesquisável: parece ser um documento escaneado (só imagens), por isso a busca não encontra palavras nele.</span>
        </div>
      )}
    </div>,
    document.body,
  );

  return (
    <>
      <IconButton tone="onViewer" label="Buscar no documento" onClick={() => s.resetSearch(true)}><Search className="h-5 w-5" /></IconButton>
      {bar}
    </>
  );
}
