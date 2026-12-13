/**
 * Leitura em voz (D18): ponte com o motor de voz do sistema.
 * - Android: plugin próprio "Tts" (android/.../TtsPlugin.java), que usa android.speech.tts.TextToSpeech.
 * - Navegador (desenvolvimento/PWA): Web Speech API, só com vozes locais (`localService`), nunca de rede.
 * O texto vai só para o motor do PC; nada é gravado nem registrado em log.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { EngineEvent, EngineItem, SpeakOpts, TtsEngine } from './player';
import type { VoiceInfo } from './voices';

export interface TtsBackend extends TtsEngine {
  /** há motor de voz nesta plataforma? */
  readonly available: boolean;
  /** vozes offline e instaladas do idioma (o nativo já filtra e ordena) */
  voices(lang: string): Promise<VoiceInfo[]>;
  /** abre a instalação de vozes do sistema (Android) */
  openInstallVoices(): Promise<void>;
}

/* ---------- Android ---------- */
interface TtsPlugin {
  getVoices(o: { lang: string }): Promise<{ voices: VoiceInfo[] }>;
  speak(o: { items: EngineItem[]; rate: number; pitch: number; voiceId?: string; lang: string; flush: boolean }): Promise<void>;
  stop(): Promise<void>;
  openInstallVoices(): Promise<void>;
  addListener(ev: 'start' | 'done', fn: (d: { id: string }) => void): Promise<PluginListenerHandle>;
  addListener(ev: 'error', fn: (d: { id?: string; code?: string }) => void): Promise<PluginListenerHandle>;
  addListener(ev: 'interrupted', fn: (d: { reason: string }) => void): Promise<PluginListenerHandle>;
  addListener(ev: 'focusGain', fn: () => void): Promise<PluginListenerHandle>;
}

function androidBackend(lang: () => string): TtsBackend {
  const Native = registerPlugin<TtsPlugin>('Tts');
  return {
    available: true,
    voices: async l => (await Native.getVoices({ lang: l })).voices ?? [],
    speak: (items, o: SpeakOpts) => Native.speak({ items, rate: o.rate, pitch: o.pitch, voiceId: o.voiceId, flush: o.flush, lang: lang() }),
    stop: () => Native.stop(),
    openInstallVoices: () => Native.openInstallVoices(),
    subscribe(fn) {
      const hs: Promise<PluginListenerHandle>[] = [
        Native.addListener('start', d => fn({ type: 'start', id: d.id })),
        Native.addListener('done', d => fn({ type: 'done', id: d.id })),
        Native.addListener('error', d => fn({ type: 'error', id: d.id, code: d.code || 'SPEAK', message: 'O motor de voz não conseguiu ler este trecho.' })),
        Native.addListener('interrupted', d => fn({ type: 'interrupted', reason: d.reason })),
        Native.addListener('focusGain', () => fn({ type: 'focusGain' })),
      ];
      return () => { hs.forEach(h => { h.then(x => x.remove()).catch(() => undefined); }); };
    },
  };
}

/* ---------- navegador ---------- */
function webBackend(): TtsBackend {
  const synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
  const subs = new Set<(e: EngineEvent) => void>();
  const emit = (e: EngineEvent) => subs.forEach(f => f(e));
  let voices: SpeechSynthesisVoice[] = [];
  const loadVoices = () => new Promise<SpeechSynthesisVoice[]>(res => {
    if (!synth) return res([]);
    const now = synth.getVoices();
    if (now.length) return res(now);
    const t = setTimeout(() => res(synth.getVoices()), 1500);
    synth.addEventListener('voiceschanged', () => { clearTimeout(t); res(synth.getVoices()); }, { once: true });
  });
  /**
   * Voz para falar (M8): a pedida, se ainda for local; sem voz pedida, a primeira voz local do idioma atual
   * (ou de qualquer idioma, se não houver). Nunca usa voz de rede.
   */
  async function pickWebVoice(id: string | undefined): Promise<SpeechSynthesisVoice | undefined> {
    if (!voices.length) voices = (await loadVoices()).filter(v => v.localService);
    if (id) return voices.find(v => v.voiceURI === id && v.localService);
    return pickLocalVoice(voices, currentLang);
  }
  return {
    available: !!synth,
    async voices(l) {
      voices = (await loadVoices()).filter(v => v.localService);
      const lang = l.toLowerCase().split('-')[0];
      return voices.filter(v => v.lang.toLowerCase().startsWith(lang)).map(v => ({ id: v.voiceURI, locale: v.lang, quality: 300, latency: 200 }));
    },
    async speak(items, o) {
      if (!synth) throw Object.assign(new Error('Este navegador não tem leitura em voz.'), { code: 'UNAVAILABLE' });
      if (o.flush) synth.cancel();
      const voice = await pickWebVoice(o.voiceId);
      if (!voice) {
        throw o.voiceId
          ? Object.assign(new Error('Esta voz não está mais disponível neste navegador.'), { code: 'VOICE' })
          : Object.assign(new Error('Nenhuma voz offline disponível.'), { code: 'NO_VOICE' });
      }
      for (const it of items) {
        const u = new SpeechSynthesisUtterance(it.text);
        u.voice = voice; u.lang = voice.lang; u.rate = o.rate; u.pitch = o.pitch;
        u.onstart = () => emit({ type: 'start', id: it.id });
        u.onend = () => emit({ type: 'done', id: it.id });
        u.onerror = ev => { if (ev.error !== 'interrupted' && ev.error !== 'canceled') emit({ type: 'error', id: it.id, code: 'SPEAK', message: 'O navegador não conseguiu ler este trecho.' }); };
        synth.speak(u);
      }
    },
    async stop() { synth?.cancel(); },
    async openInstallVoices() { throw Object.assign(new Error('Instale vozes nas configurações do sistema.'), { code: 'UNAVAILABLE' }); },
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
  };
}

/** Primeira voz local (sem rede) do idioma `lang`; sem nenhuma do idioma, a primeira local. Puro, para teste. */
export function pickLocalVoice<V extends { lang: string; localService: boolean }>(list: readonly V[], lang: string): V | undefined {
  const local = list.filter(v => v.localService);
  const base = lang.toLowerCase().split('-')[0];
  return local.find(v => v.lang.toLowerCase() === lang.toLowerCase())
    ?? local.find(v => v.lang.toLowerCase().split(/[-_]/)[0] === base)
    ?? local[0];
}

let backend: TtsBackend | null = null;
let currentLang = 'pt-BR';
/** Idioma das vozes (BCP 47). Padrão pt-BR. */
export function setTtsLang(lang: string) { if (/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$/.test(lang)) currentLang = lang; }
export const ttsLang = () => currentLang;

export function getBackend(): TtsBackend {
  if (!backend) backend = Capacitor.getPlatform() === 'android' ? androidBackend(ttsLang) : webBackend();
  return backend;
}

/** Mensagem para o usuário a partir do código de erro do nativo. */
export function errorMessage(code: string | undefined): string {
  switch (code) {
    case 'NO_VOICE': return 'Não há voz em português instalada para uso sem internet.';
    case 'VOICE': return 'Esta voz precisa de internet ou não está instalada. Escolha outra.';
    case 'UNAVAILABLE': return 'O motor de voz do PC não respondeu.';
    case 'FOCUS': return 'Outro app está usando o áudio agora.';
    case 'INPUT': return 'Trecho inválido para leitura.';
    case 'BACKGROUND': return 'A leitura pausou porque o app saiu da tela.';
    case 'INTERRUPTED': return 'A leitura foi interrompida.';
    case 'STOPPED': return 'A leitura foi parada.';
    default: return 'O motor de voz falhou. Tente de novo.';
  }
}
