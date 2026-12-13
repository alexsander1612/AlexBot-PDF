/**
 * Fila do toast global (G84/DB-4), lógica pura e testável no node (sem React nem DOM).
 * Padrão snackbar do Material (D45): um aviso por vez, na ordem em que chegaram; some sozinho; erro fica mais tempo.
 * A interface fica em src/app/toast.tsx.
 */
export type ToastTone = 'info' | 'success' | 'error';

export interface ToastInput {
  text: string;
  tone?: ToastTone;
  /** Rótulo de um botão de ação (ex.: "Desfazer"). */
  action?: string;
  onAction?: () => void;
}

export interface ToastItem {
  id: number;
  text: string;
  tone: ToastTone;
  action?: string;
  onAction?: () => void;
  durationMs: number;
}

/** Tempo na tela, em ms. Com botão de ação o aviso fica mais, para dar tempo de tocar. */
export const TOAST_MS = Object.freeze({ info: 4000, success: 4000, error: 6000, withAction: 8000 });
/** Quantos avisos esperam na fila (fora o que está na tela). Acima disso sai o mais antigo que NÃO é erro (erro nunca é descartado, M-4). */
export const TOAST_QUEUE_MAX = 3;

export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: h => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export function durationFor(t: Pick<ToastInput, 'tone' | 'action'>): number {
  if (t.action) return TOAST_MS.withAction;
  return TOAST_MS[t.tone ?? 'info'];
}

export function createToastQueue(timers: Timers = realTimers) {
  let current: ToastItem | null = null;
  let waiting: ToastItem[] = [];
  let handle: unknown = null;
  let seq = 0;
  let paused = false;   // M-4: com diálogo modal aberto o aviso espera (não aparece e o tempo não corre)
  const listeners = new Set<() => void>();
  const emit = () => { for (const l of [...listeners]) l(); };

  const arm = () => {
    if (handle !== null) timers.clear(handle);
    handle = current && !paused ? timers.set(() => { handle = null; next(); }, current.durationMs) : null;
  };
  const next = () => {
    current = waiting.shift() ?? null;
    arm();
    emit();
  };
  const same = (a: ToastItem | undefined | null, text: string, tone: ToastTone) => !!a && a.text === text && a.tone === tone;

  return {
    /** Mostra (ou enfileira) um aviso. Devolve o id; texto vazio é ignorado (-1). */
    show(input: ToastInput): number {
      const text = String(input.text ?? '').trim();
      if (!text) return -1;
      const tone: ToastTone = input.tone === 'error' || input.tone === 'success' ? input.tone : 'info';
      // o mesmo aviso repetido em seguida não se acumula: o da tela ganha tempo de novo
      if (same(current, text, tone) && waiting.length === 0) { arm(); return current!.id; }
      const last = waiting[waiting.length - 1];
      if (same(last, text, tone)) return last.id;
      const item: ToastItem = { id: ++seq, text, tone, action: input.action, onAction: input.onAction, durationMs: durationFor({ tone, action: input.action }) };
      if (!current) { current = item; arm(); emit(); return item.id; }
      waiting.push(item);
      while (waiting.length > TOAST_QUEUE_MAX) {
        const i = waiting.findIndex(t => t.tone !== 'error');
        if (i < 0) break;            // só erros na espera: ficam todos
        waiting.splice(i, 1);
      }
      emit();
      return item.id;
    },
    /** Fecha o aviso da tela (ou só o de id indicado) e passa ao próximo. */
    dismiss(id?: number): void {
      if (id !== undefined && current?.id !== id) {
        const before = waiting.length;
        waiting = waiting.filter(t => t.id !== id);
        if (waiting.length !== before) emit();
        return;
      }
      if (current) next();
    },
    /** Segura o aviso (ex.: diálogo modal aberto): some da tela e o tempo para. `resume` mostra de novo com o tempo cheio. */
    pause(): void { if (paused) return; paused = true; arm(); emit(); },
    resume(): void { if (!paused) return; paused = false; arm(); emit(); },
    /** O aviso atual deve aparecer agora? (falso com a fila pausada) */
    visible: (): ToastItem | null => (paused ? null : current),
    /** Esvazia tudo (ex.: testes). */
    clear(): void { waiting = []; current = null; arm(); emit(); },
    current: (): ToastItem | null => current,
    pending: (): number => waiting.length,
    subscribe(fn: () => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}

export type ToastQueue = ReturnType<typeof createToastQueue>;

/* ---------- posição (spec F2 §7 da Dália, D53) ---------- */
/** setToastBottom (D69): número finito vira px inteiro >= 0; null, NaN ou infinito voltam ao padrão da rota (null). */
export function normalizeToastBottom(px: number | null | undefined): number | null {
  if (px === null || px === undefined || typeof px !== 'number' || !Number.isFinite(px)) return null;
  return Math.max(0, Math.round(px));
}
/** Distância do toast até o rodapé nas telas com barra inferior: `layout.toast-bottom` (64 da barra + 16 de folga). */
export const TOAST_BOTTOM_PX = 80;
/** Distância nas telas sem barra inferior (visualizador, ferramentas, configurações) e no desktop com trilho lateral. */
export const TOAST_BOTTOM_BARE_PX = 16;
/** Rotas que mostram a barra inferior das abas (as filhas do Shell no main.tsx). */
export const TAB_ROUTES: readonly string[] = ['/inicio', '/arquivos', '/favoritos', '/ferramentas'];

/** Distância do rodapé (sem a área segura) para a rota atual, no celular. */
export function toastBottomFor(pathname: string): number {
  const p = pathname.replace(/\/+$/, '') || '/';
  return TAB_ROUTES.includes(p) ? TOAST_BOTTOM_PX : TOAST_BOTTOM_BARE_PX;
}
