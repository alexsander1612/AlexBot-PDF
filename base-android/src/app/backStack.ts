/**
 * Pilha do "voltar" fora do leitor (D90, padrão Android/Material, D45). Lógica pura, testada no node.
 * Cada camada aberta (folha, diálogo, modo de seleção) entra na pilha. O voltar do Android (ou Esc) age na camada
 * de cima: se for 'dispensavel', fecha; se for 'critico' (D13: salvar alterações, senha, apagar), não fecha — só um
 * botão da própria camada resolve. Sem camadas, o voltar navega (tela anterior; na Início, sai do app).
 */
export type DismissMode = 'dispensavel' | 'critico';

export interface BackLayer { id: number; mode: DismissMode; close: () => void; onBlocked?: () => void }

export function createBackStack() {
  let layers: BackLayer[] = [];
  let seq = 0;
  return {
    /**
     * Registra uma camada aberta; devolve a função que a tira da pilha (chamar ao fechar/desmontar).
     * `onBlocked`: numa camada crítica, o que fazer quando o voltar é recusado (ex.: perguntar "Sair sem salvar?").
     */
    push(mode: DismissMode, close: () => void, onBlocked?: () => void): () => void {
      const layer: BackLayer = { id: ++seq, mode, close, onBlocked };
      layers.push(layer);
      return () => { layers = layers.filter(l => l !== layer); };
    },
    /** Trata um "voltar": 'fechou' (camada dispensável fechada), 'bloqueado' (camada crítica) ou 'vazio' (navegar). */
    back(): 'fechou' | 'bloqueado' | 'vazio' {
      const top = layers[layers.length - 1];
      if (!top) return 'vazio';
      if (top.mode === 'critico') { top.onBlocked?.(); return 'bloqueado'; }   // ex.: "Sair sem salvar?" 
      layers = layers.slice(0, -1);
      top.close();
      return 'fechou';
    },
    size: () => layers.length,
    top: (): BackLayer | undefined => layers[layers.length - 1],
  };
}

export const backStack = createBackStack();

/**
 * O que o voltar faz sem camadas abertas: no leitor quem trata é ele (D22); na Início sai; nas outras volta.
 * D1 (Otto): decide pelo `history.state.idx` do React Router (posição na pilha desta sessão), como o ViewerHost —
 * NUNCA pelo `history.length`, que não diminui: com idx 0 não há para onde voltar, então vai para a Início.
 */
export function backAction(hash: string, idx: number | undefined): 'leitor' | 'sair' | 'voltar' | 'inicio' {
  const path = (hash.replace(/^#/, '') || '/').replace(/[?].*$/, '');
  if (path.startsWith('/ver/')) return 'leitor';
  if (path === '/inicio' || path === '/') return 'sair';
  return (idx ?? 0) > 0 ? 'voltar' : 'inicio';
}

/** idx do React Router guardado no history.state (0 se não houver). */
export const routerIdx = (state: unknown): number => {
  const v = (state as { idx?: unknown } | null)?.idx;
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
};

/** Deslizar a folha para baixo fecha quando passa deste tanto (px) ou de 30% da altura. */
export function swipeCloses(dy: number, height: number): boolean {
  return dy > Math.min(120, Math.max(60, height * 0.3));
}
