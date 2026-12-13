/**
 * Lógica pura das telas Início e Arquivos (spec F2 da Dália): estado da miniatura, textos da 2ª linha e a conta da
 * grade virtual. Sem React nem DOM: testada em tests/telas-luna.test.ts.
 */
import type { ThumbResult } from '../../core/pdf/thumbQueue';

/** Estados da miniatura na tela (spec §1). 'nao-encontrado' é o arquivo sumido. */
export type ThumbView = 'carregando' | 'ok' | 'senha' | 'grande' | 'falhou' | 'desligado' | 'nao-encontrado';

/** `url`: a miniatura guardada (tabela thumbs, v3). */
export interface ThumbSource { missing?: boolean; url?: string; thumbState?: 'tentando' | 'falhou' | 'senha' | 'grande' }

/**
 * Estado a partir do que já está no banco, sem pedir nada ao motor. `null` = ainda não se sabe: pedir a miniatura
 * quando o item ficar visível. C-1 (Otto): 'tentando' é a marca que o PRÓPRIO motor grava durante o pedido; aqui ela
 * vale o mesmo que "sem estado" (nunca vira 'falhou' na tela). Sobra de queda quem resolve é o motor (recover/decided).
 */
export function initialThumb(d: ThumbSource): { view: ThumbView; url?: string } | null {
  if (d.missing) return { view: 'nao-encontrado' };
  if (d.thumbState === 'senha') return { view: 'senha' };
  if (d.thumbState === 'grande') return { view: 'grande' };
  if (d.thumbState === 'falhou') return { view: 'falhou' };
  if (d.url) return { view: 'ok', url: d.url };
  return null;
}

/**
 * Gatilho do efeito do useThumb (C-1): só muda quando muda o que a tela mostra. 'tentando' e "sem estado" dão o mesmo
 * gatilho, então as gravações que o motor faz durante o pedido ('tentando', e a limpeza no cancelamento) não
 * reiniciam o efeito nem cancelam o próprio pedido.
 */
export function thumbTrigger(d: ThumbSource): string {
  if (d.missing) return 'nao-encontrado';
  if (d.thumbState === 'senha' || d.thumbState === 'grande' || d.thumbState === 'falhou') return d.thumbState;
  return d.url ? 'ok' : 'pedir';
}

/** Resposta do motor da Lia → estado da tela. */
export function fromResult(r: ThumbResult): { view: ThumbView; url?: string } {
  if (r.tipo === 'ok') return { view: 'ok', url: r.url };
  if (r.tipo === 'indisponivel') return { view: 'nao-encontrado' };   // o arquivo não está mais disponível
  return { view: r.tipo };
}

/** 2ª linha da lista (spec §2): "2,3 MB, 12 nov"; senha: "Protegido por senha, 410 KB"; sumido: "Arquivo não encontrado". */
export function metaLine(view: ThumbView | null, size: string, date: string): string {
  if (view === 'nao-encontrado') return 'Arquivo não encontrado';
  if (view === 'senha') return `Protegido por senha, ${size}`;
  return [size, date].filter(Boolean).join(', ');
}

/** Rótulo de acessibilidade da miniatura (spec §1): só o cadeado é lido; o resto é decorativo. */
export const thumbLabel = (view: ThumbView | null) => (view === 'senha' ? 'Protegido por senha' : undefined);

/* ---------- grade virtual (spec §3) ---------- */
export const GRID_MIN = 148, GRID_GAP_X = 12, GRID_GAP_Y = 16, GRID_SIDE = 16;
/** Altura do texto embaixo do papel: nome em 2 linhas (sm) + tamanho (xs) + folga. */
export const GRID_TEXT_H = 64;

/** Colunas, largura da célula e altura da linha da grade para a largura dada do contêiner. */
export function gridLayout(width: number): { cols: number; cell: number; rowH: number } {
  const inner = Math.max(0, width - 2 * GRID_SIDE);
  const cols = Math.max(1, Math.floor((inner + GRID_GAP_X) / (GRID_MIN + GRID_GAP_X)));
  const cell = Math.max(GRID_MIN, (inner - (cols - 1) * GRID_GAP_X) / cols);
  return { cols, cell, rowH: Math.ceil(cell * 1.414) + GRID_TEXT_H + GRID_GAP_Y };
}

/** Intervalo [início, fim) de LINHAS que precisam existir no DOM, dado o topo da lista na janela. */
export function visibleRows(top: number, viewportH: number, rowH: number, rows: number, overscan: number): [number, number] {
  const start = Math.max(0, Math.min(rows, Math.floor(-top / rowH) - overscan));
  const end = Math.max(start, Math.min(rows, Math.ceil((viewportH - top) / rowH) + overscan));
  return [start, end];
}
