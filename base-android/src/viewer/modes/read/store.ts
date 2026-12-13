/** Estado do modo Ler compartilhado entre a barra de busca, o realce nas páginas e o diálogo de links. */
import { create } from 'zustand';
import type { PDFDocumentProxy } from '../../../core/pdf/engine';
import type { SearchHit } from '../../../core/pdf/search';
import type { UrlCheck } from '../../../core/pdf/links';

export type SearchStatus = 'idle' | 'searching' | 'done' | 'error';
interface ReadState {
  /* busca (S07) */
  searchOpen: boolean;
  query: string;
  hits: SearchHit[];
  active: number;            // índice em hits (-1 = nenhum)
  status: SearchStatus;
  progress: { done: number; total: number };
  noText: boolean;
  pdf: PDFDocumentProxy | null;     // documento a que os resultados pertencem
  set(p: Partial<ReadState>): void;
  resetSearch(open?: boolean): void;
  /* link externo aguardando confirmação */
  pendingUrl: Extract<UrlCheck, { ok: true }> | null;
}

export const useRead = create<ReadState>(set => ({
  searchOpen: false, query: '', hits: [], active: -1, status: 'idle', progress: { done: 0, total: 0 }, noText: false, pdf: null,
  pendingUrl: null,
  set: p => set(p),
  resetSearch: (open = false) => set({ searchOpen: open, query: '', hits: [], active: -1, status: 'idle', progress: { done: 0, total: 0 }, noText: false, pdf: null }),
}));
