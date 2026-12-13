/**
 * Leitura em voz (D18): estado da interface ligado ao player (core/tts/player.ts).
 * Um player por documento aberto; `startReading(ctx)` começa do trecho selecionado ou da página atual.
 * A voz, a velocidade e o tom ficam nas configurações (ttsVoice, ttsRate, ttsPitch).
 */
import { create } from 'zustand';
import type { ViewerCtx } from '../types';
import type { PDFDocumentProxy } from '../../core/pdf/engine';
import { createPlayer, type Player, type PlayerState, type Pos } from '../../core/tts/player';
import { createPdfSource, type PdfSource } from '../../core/tts/source';
import { getBackend, setTtsLang, ttsLang, errorMessage } from '../../core/tts/native';
import { pickVoice, type VoiceInfo } from '../../core/tts/voices';
import { getSetting, setSetting } from '../../core/settings';

export type VoicesStatus = 'idle' | 'loading' | 'ready' | 'error';

interface TtsUi {
  /** barra de leitura aberta */
  open: boolean;
  /** documento ao qual o player pertence */
  pdf: PDFDocumentProxy | null;
  player: Player | null;
  ps: PlayerState | null;
  voices: VoiceInfo[];
  voicesStatus: VoicesStatus;
  /** voz em uso (a salva ou a melhor automaticamente) */
  voice: VoiceInfo | undefined;
  /** o usuário escolheu a voz (false = automática) */
  voiceChosen: boolean;
  sheet: boolean;
  /** altura da TtsBar na tela (G83: o toast do visualizador sobe acima dela) */
  barH: number;
  set(p: Partial<TtsUi>): void;
}

export const useTts = create<TtsUi>(set => ({
  open: false, pdf: null, player: null, ps: null, voices: [], voicesStatus: 'idle', voice: undefined, voiceChosen: false, sheet: false, barH: 0,
  set: p => set(p),
}));

let offPlayer: (() => void) | null = null;
let source: PdfSource | null = null;

/** Mensagem curta do erro do player (códigos do nativo viram texto em português). */
export function playerError(ps: PlayerState | null): string | null {
  if (!ps?.error) return null;
  return ['NO_VOICE', 'VOICE', 'UNAVAILABLE', 'FOCUS', 'INPUT'].includes(ps.error.code) ? errorMessage(ps.error.code) : ps.error.message;
}

/** Idioma do documento (/Lang do catálogo), se for um código válido; senão pt-BR. */
async function docLang(pdf: PDFDocumentProxy): Promise<string> {
  try {
    const meta = await pdf.getMetadata();
    const l = (meta.info as { Language?: unknown } | undefined)?.Language;
    if (typeof l === 'string' && /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$/.test(l)) return l;
  } catch { /* sem metadados */ }
  return 'pt-BR';
}

/** Carrega as vozes offline do idioma e escolhe a salva ou a melhor. Se o idioma do documento não tiver voz, cai para pt-BR. */
export async function loadVoices(lang = ttsLang()): Promise<VoiceInfo | undefined> {
  const st = useTts.getState();
  st.set({ voicesStatus: 'loading' });
  try {
    const be = getBackend();
    let list = await be.voices(lang);
    if (!list.length && !lang.toLowerCase().startsWith('pt')) { lang = 'pt-BR'; list = await be.voices(lang); }
    setTtsLang(lang);
    const saved = await getSetting('ttsVoice');
    const voice = pickVoice(list, saved || undefined, lang);
    useTts.getState().set({ voices: list, voicesStatus: 'ready', voice, voiceChosen: !!saved && voice?.id === saved });
    return voice;
  } catch {
    useTts.getState().set({ voices: [], voicesStatus: 'error', voice: undefined });
    return undefined;
  }
}

function ensurePlayer(pdf: PDFDocumentProxy, near: number): Player {
  const st = useTts.getState();
  if (st.player && st.pdf === pdf) return st.player;
  stopReading();
  source = createPdfSource(pdf, near);
  const player = createPlayer(getBackend(), source, { rate: 1, pitch: 1 });
  offPlayer = player.subscribe(() => useTts.getState().set({ ps: player.getState() }));
  useTts.getState().set({ pdf, player, ps: player.getState() });
  return player;
}

/** Página e texto selecionados dentro do visualizador (seleção que começa numa página). */
function selectionStart(): { page: number; text: string } | null {
  const sel = typeof document !== 'undefined' ? document.getSelection() : null;
  const text = sel?.toString().trim();
  if (!sel || !text || !sel.anchorNode) return null;
  const el = (sel.anchorNode.nodeType === 1 ? sel.anchorNode as Element : sel.anchorNode.parentElement)?.closest('[data-page]');
  const page = Number(el?.getAttribute('data-page'));
  return Number.isInteger(page) && page >= 0 ? { page, text } : null;
}

/** "Ouvir": abre a barra e começa a ler do trecho selecionado ou do começo da página atual. */
export async function startReading(ctx: ViewerCtx): Promise<void> {
  const be = getBackend();
  const player = ensurePlayer(ctx.pdf, ctx.current);
  useTts.getState().set({ open: true });
  if (!be.available) return;           // a barra mostra o aviso
  const sel = selectionStart();
  const [rate, pitch, lang] = await Promise.all([getSetting('ttsRate'), getSetting('ttsPitch'), docLang(ctx.pdf)]);
  const voice = await loadVoices(lang);
  if (useTts.getState().player !== player) return;
  await player.setOptions({ rate, pitch, voiceId: voice?.id });
  if (!voice) return;                   // a barra oferece instalar vozes
  let from: Pos = { page: Math.max(0, Math.min(ctx.current, ctx.pdf.numPages - 1)), idx: 0 };
  if (sel && source) {
    const p = await source.posForSelection(sel.page, sel.text).catch(() => null);
    if (p) from = p;
    document.getSelection()?.removeAllRanges();
  }
  if (useTts.getState().player !== player) return;
  await player.play(from);
}

/** Para a leitura e fecha a barra (ao sair do documento, trocar de modo ou de PDF). */
export function stopReading(): void {
  const st = useTts.getState();
  st.player?.destroy();
  offPlayer?.();
  offPlayer = null;
  source = null;
  st.set({ open: false, pdf: null, player: null, ps: null, sheet: false });
}

/** Troca a voz ('' = automática, a melhor instalada) e lembra a escolha. */
export async function chooseVoice(id: string): Promise<void> {
  const st = useTts.getState();
  const voice = id ? st.voices.find(v => v.id === id) : pickVoice(st.voices, undefined, ttsLang());
  await setSetting('ttsVoice', id && voice ? id : '');
  useTts.getState().set({ voice, voiceChosen: !!id && !!voice });
  await st.player?.setOptions({ voiceId: voice?.id });
}

export async function setRate(rate: number): Promise<void> {
  await setSetting('ttsRate', rate);
  await useTts.getState().player?.setOptions({ rate: await getSetting('ttsRate') });
}

export async function setPitch(pitch: number): Promise<void> {
  await setSetting('ttsPitch', pitch);
  await useTts.getState().player?.setOptions({ pitch: await getSetting('ttsPitch') });
}
