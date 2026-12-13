/**
 * Leitura em voz (D18): fila de frases e estado. Puro (sem DOM nem Capacitor): o motor e as frases são injetados,
 * então tests/tts.test.ts roda isto com um motor falso.
 *
 * - Mantém AHEAD frases já entregues ao motor (QUEUE_ADD no nativo) para não haver silêncio entre elas.
 * - O evento `start` do motor diz qual frase está tocando (é ela que fica realçada); `done` puxa a próxima.
 * - O motor do Android não pausa: pausar = parar e lembrar a frase; continuar = falar de novo a partir dela.
 * - Cada recomeço (tocar, pular, mudar velocidade/voz) troca a geração `gen`; eventos e tarefas da geração antiga são ignorados.
 * - Passa para a página seguinte sozinho e pula páginas sem texto. No fim do documento, para.
 */
import type { Sentence } from './segment.ts';

export type TtsStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';
export interface EngineItem { id: string; text: string }
export interface SpeakOpts { rate: number; pitch: number; voiceId?: string; flush: boolean }
export type EngineEvent =
  | { type: 'start' | 'done'; id: string }
  | { type: 'error'; id?: string; code?: string; message?: string }
  | { type: 'interrupted'; reason: string }      // foco de áudio perdido, fone removido, app em segundo plano
  | { type: 'focusGain' };
export interface TtsEngine {
  speak(items: EngineItem[], o: SpeakOpts): Promise<void>;
  stop(): Promise<void>;
  subscribe(fn: (e: EngineEvent) => void): () => void;
}
export interface SentenceSource { numPages: number; sentences(pageIndex: number): Promise<Sentence[]> }
export interface Pos { page: number; idx: number }
export interface PlayerOpts { rate: number; pitch: number; voiceId?: string }
export interface PlayerState {
  status: TtsStatus;
  /** frase atual (realçada) e onde ela está */
  current: Sentence | null;
  pos: Pos | null;
  opts: PlayerOpts;
  error: { code: string; message: string } | null;
  /** chegou ao fim do documento */
  ended: boolean;
  /** o documento não tem nenhuma frase (PDF só de imagem) */
  noText: boolean;
}
export interface Player {
  getState(): PlayerState;
  subscribe(fn: () => void): () => void;
  play(from: Pos): Promise<void>;
  pause(): void;
  resume(): Promise<void>;
  toggle(): Promise<void>;
  next(): Promise<void>;
  prev(): Promise<void>;
  stop(): void;
  setOptions(o: Partial<PlayerOpts>): Promise<void>;
  destroy(): void;
}

export const AHEAD = 3;
/**
 * Recusas do nativo que NÃO são erro (I5): BACKGROUND = o app saiu da tela antes de a fala tocar;
 * INTERRUPTED = foco de áudio perdido ou fone removido; STOPPED = um stop chegou antes. O player fica pausado (ou ignora).
 */
export const STALE_CODES: ReadonlySet<string> = new Set(['BACKGROUND', 'INTERRUPTED', 'STOPPED']);
export const RATE = { min: 0.5, max: 2 } as const;
export const PITCH = { min: 0.5, max: 2 } as const;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

interface Queued { id: string; pos: Pos; s: Sentence }

export function createPlayer(engine: TtsEngine, source: SentenceSource, opts: PlayerOpts): Player {
  let state: PlayerState = { status: 'idle', current: null, pos: null, opts: norm(opts), error: null, ended: false, noText: false };
  const subs = new Set<() => void>();
  const set = (p: Partial<PlayerState>) => { state = { ...state, ...p }; subs.forEach(f => f()); };

  let gen = 0;
  let inflight: Queued[] = [];
  let cursor: Pos | null = null;          // última frase entregue ao motor nesta geração
  let exhausted = false;                  // não há mais frases depois do cursor
  let autoResume = false;                 // pausado por perda passageira de foco: volta sozinho
  let chain: Promise<void> = Promise.resolve();
  const pages = new Map<number, Promise<Sentence[]>>();

  function norm(o: PlayerOpts): PlayerOpts {
    return { rate: clamp(Number(o.rate) || 1, RATE.min, RATE.max), pitch: clamp(Number(o.pitch) || 1, PITCH.min, PITCH.max), voiceId: o.voiceId || undefined };
  }
  function page(i: number): Promise<Sentence[]> {
    let p = pages.get(i);
    if (!p) {
      p = source.sentences(i).catch(() => [] as Sentence[]);   // página que falha = página sem texto
      pages.set(i, p);
    }
    return p;
  }
  /** Primeira posição válida em `p` ou depois dela. */
  async function resolve(p: Pos): Promise<Pos | null> {
    for (let pg = Math.max(0, p.page), idx = Math.max(0, p.idx); pg < source.numPages; pg++, idx = 0) {
      const ss = await page(pg);
      if (idx < ss.length) return { page: pg, idx };
    }
    return null;
  }
  const after = (p: Pos) => resolve({ page: p.page, idx: p.idx + 1 });
  async function before(p: Pos): Promise<Pos | null> {
    if (p.idx > 0) return { page: p.page, idx: p.idx - 1 };
    for (let pg = p.page - 1; pg >= 0; pg--) {
      const ss = await page(pg);
      if (ss.length) return { page: pg, idx: ss.length - 1 };
    }
    return null;
  }
  const sentenceAt = async (p: Pos) => (await page(p.page))[p.idx];

  function halt() { gen++; inflight = []; cursor = null; exhausted = false; }

  function fail(e: unknown) {
    const err = e as { code?: string; message?: string };
    halt();
    set({ status: 'error', error: { code: err?.code || 'UNKNOWN', message: err?.message || 'Falha no motor de voz.' } });
    engine.stop().catch(() => undefined);
  }

  function finish() {
    halt();
    set({ status: 'idle', current: null, pos: null, ended: true });
    engine.stop().catch(() => undefined);
  }

  /** Completa a fila até AHEAD frases. Serializado pela `chain`. */
  async function fill(g: number, start: Pos | null, flush: boolean) {
    if (g !== gen) return;
    const batch: Queued[] = [];
    while (inflight.length + batch.length < AHEAD && !exhausted) {
      const p = cursor ? await after(cursor) : start;
      if (g !== gen) return;
      if (!p) { exhausted = true; break; }
      const s = await sentenceAt(p);
      if (g !== gen) return;
      batch.push({ id: `t${g}-${p.page}-${p.idx}`, pos: p, s });
      cursor = p;
    }
    if (!batch.length) {
      if (!inflight.length && exhausted) finish();
      return;
    }
    inflight.push(...batch);
    try {
      await engine.speak(batch.map(b => ({ id: b.id, text: b.s.text })), { ...state.opts, flush });
    } catch (e) {
      if (g !== gen) return;
      const code = (e as { code?: string } | null)?.code;
      if (code && STALE_CODES.has(code)) {
        // o nativo descartou a fala (app saiu da tela, interrupção ou stop, I5): não é erro, fica pausado
        if (code === 'STOPPED') return;
        halt();
        autoResume = false;
        if (state.status === 'playing' || state.status === 'loading') set({ status: 'paused' });
        return;
      }
      fail(e);
    }
  }
  const pump = (g: number, start: Pos | null = null, flush = false) => {
    chain = chain.then(() => fill(g, start, flush)).catch(fail);
    return chain;
  };

  const offEngine = engine.subscribe(e => {
    if (e.type === 'start') {
      const k = inflight.findIndex(x => x.id === e.id);
      if (k < 0) return;
      inflight = inflight.slice(k);
      set({ status: 'playing', current: inflight[0].s, pos: inflight[0].pos });
    } else if (e.type === 'done') {
      const k = inflight.findIndex(x => x.id === e.id);
      if (k < 0) return;
      inflight = inflight.slice(k + 1);
      void pump(gen);
    } else if (e.type === 'error') {
      if (e.id && !inflight.some(x => x.id === e.id)) return;   // de uma geração antiga
      if (state.status === 'idle' || state.status === 'paused') return;
      fail(e);
    } else if (e.type === 'interrupted') {
      if (state.status !== 'playing' && state.status !== 'loading') return;
      halt();
      autoResume = e.reason === 'transient';
      set({ status: 'paused' });                                  // o nativo já parou a fala
    } else if (e.type === 'focusGain') {
      if (autoResume && state.status === 'paused') { autoResume = false; void api.resume(); }
    }
  });

  const api: Player = {
    getState: () => state,
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },

    async play(from) {
      halt();
      const g = gen;
      autoResume = false;
      set({ status: 'loading', error: null, ended: false, noText: false });
      await engine.stop().catch(() => undefined);
      if (g !== gen) return;
      const p = await resolve(from);
      if (g !== gen) return;
      if (!p) {
        // nada daqui até o fim: o documento inteiro não tem texto?
        let any = false;
        for (let pg = 0; pg < Math.min(from.page, source.numPages) && !any; pg++) any = (await page(pg)).length > 0;
        if (g !== gen) return;
        set({ status: 'idle', current: null, pos: null, ended: any, noText: !any });
        return;
      }
      const s = await sentenceAt(p);
      if (g !== gen) return;
      set({ status: 'playing', current: s, pos: p });
      await pump(g, p, true);
    },

    pause() {
      if (state.status !== 'playing' && state.status !== 'loading') return;
      halt();
      autoResume = false;
      set({ status: 'paused' });
      engine.stop().catch(() => undefined);
    },

    async resume() {
      if (state.status === 'playing' || state.status === 'loading') return;
      await api.play(state.pos ?? { page: 0, idx: 0 });
    },

    async toggle() {
      if (state.status === 'playing' || state.status === 'loading') api.pause();
      else await api.resume();
    },

    async next() {
      const base = state.pos;
      if (!base) return;
      const p = await after(base);
      if (p) await api.play(p);
    },

    async prev() {
      const base = state.pos;
      if (!base) return;
      const p = await before(base);
      await api.play(p ?? base);
    },

    stop() {
      halt();
      autoResume = false;
      set({ status: 'idle', current: null, pos: null, error: null });
      engine.stop().catch(() => undefined);
    },

    async setOptions(o) {
      set({ opts: norm({ ...state.opts, ...o }) });
      // vale já na frase atual: recomeça dela
      if ((state.status === 'playing' || state.status === 'loading') && state.pos) await api.play(state.pos);
    },

    destroy() {
      api.stop();
      offEngine();
      subs.clear();
    },
  };
  return api;
}
