/**
 * Barra de leitura em voz (D18): flutua acima da barra inferior do modo Ler (portal no body, para não sumir com o
 * cromo escondido). Tocar/pausar, frase anterior e próxima, velocidade (toque alterna), ajustes de voz e fechar.
 * Acompanha a frase lida rolando a página, a não ser que o usuário tenha rolado há pouco.
 */
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Play, Pause, SkipBack, SkipForward, X, SlidersHorizontal, LoaderCircle, Download } from 'lucide-react';
import type { ViewerCtx } from '../types';
import { IconButton } from '../../ui/primitives';
import { pdfRectToLocalBox } from '../../core/pdf/coords';
import { getBackend } from '../../core/tts/native';
import { nextRate, rateLabel } from '../../core/tts/voices';
import { useTts, stopReading, setRate, playerError, startReading } from './store';
import VoiceSheet from './VoiceSheet';
import { textoDePlataforma } from '../../ui/plataforma.ts';
import { TTS_BAR_BOTTOM } from '../layout';

/** Distância da barra até o pé da tela: acima do indicador de página do visualizador (layout.ts, G83). */
const BAR_BOTTOM = TTS_BAR_BOTTOM;
/** Depois de o usuário rolar, a leitura não puxa a página por este tempo. */
const USER_SCROLL_MS = 5000;

export default function TtsBar({ ctx }: { ctx: ViewerCtx }) {
  const open = useTts(s => s.open);
  const mine = useTts(s => s.pdf === ctx.pdf);
  const ps = useTts(s => s.ps);
  const player = useTts(s => s.player);
  const voicesStatus = useTts(s => s.voicesStatus);
  const voice = useTts(s => s.voice);
  const set = useTts(s => s.set);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const lastUser = useRef(0);
  const barRef = useRef<HTMLElement>(null);

  // G83: informa a altura real da barra (cresce com o aviso) para o toast do visualizador ficar acima dela
  const shown = open && mine;
  useEffect(() => {
    const el = barRef.current;
    if (!shown || !el) { set({ barH: 0 }); return; }
    const ro = new ResizeObserver(() => set({ barH: el.getBoundingClientRect().height }));
    ro.observe(el);
    set({ barH: el.getBoundingClientRect().height });
    return () => { ro.disconnect(); set({ barH: 0 }); };
  }, [shown, set]);

  // para ao sair do modo Ler, do documento ou ao trocar o PDF (D18, D37)
  useEffect(() => () => stopReading(), [ctx.pdf]);

  // pausa se a página do app sair de vista (navegador; no Android o nativo já para no onPause)
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'hidden') useTts.getState().player?.pause(); };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // gesto do usuário = ele está olhando outra parte; não puxar a página por um tempo
  useEffect(() => {
    const mark = () => { lastUser.current = Date.now(); };
    const o = { passive: true, capture: true } as const;
    window.addEventListener('touchmove', mark, o);
    window.addEventListener('wheel', mark, o);
    return () => { window.removeEventListener('touchmove', mark, o); window.removeEventListener('wheel', mark, o); };
  }, []);

  // acompanha a frase lida
  const cur = ps?.current;
  useEffect(() => {
    if (!open || !mine || !cur?.rects?.length || Date.now() - lastUser.current < USER_SCROLL_MS) return;
    const c = ctxRef.current;
    const r = cur.rects[0];
    const h = c.page(cur.pageIndex);
    if (h) {
      const box = pdfRectToLocalBox(r, h.viewport);
      const pr = h.el.getBoundingClientRect();
      const top = pr.top + box.top, bottom = top + box.height;
      if (top >= 72 && bottom <= window.innerHeight - BAR_BOTTOM - 72) return;   // já está à vista
    }
    c.goTo(cur.pageIndex, [(r[0] + r[2]) / 2, Math.max(r[1], r[3])]);
  }, [cur, open, mine]);

  if (!open || !mine) return null;

  const status = ps?.status ?? 'idle';
  const playing = status === 'playing' || status === 'loading';
  const be = getBackend();
  const err = playerError(ps);
  const noVoice = be.available && voicesStatus === 'ready' && !voice;
  const rate = ps?.opts.rate ?? 1;

  let note: string | null = null;
  if (!be.available) note = textoDePlataforma('Este aparelho não tem leitura em voz disponível.', 'Este PC não tem leitura em voz disponível.');
  else if (voicesStatus === 'error') note = 'Não foi possível consultar as vozes do PC.';
  else if (noVoice) note = 'Não há voz em português instalada para uso sem internet.';
  else if (ps?.noText) note = 'Este PDF não tem texto para ler (parece ser só imagem).';
  else if (ps?.ended) note = 'Fim do documento.';
  else if (err) note = err;

  const toggle = () => {
    if (!player) return;
    if (ps?.ended || (!ps?.pos && status === 'idle')) { void startReading(ctx).catch(() => undefined); return; }
    void player.toggle();
  };
  const install = () => { be.openInstallVoices().catch(() => ctx.toast('Não foi possível abrir a instalação de vozes.', 'error')); };

  return createPortal(
    <>
      <section ref={barRef} aria-label="Leitura em voz" className="fixed inset-x-2 z-20 mx-auto max-w-md rounded-xl bg-bg text-text shadow-pop"
        style={{ bottom: `calc(${BAR_BOTTOM}px + env(safe-area-inset-bottom))` }}>
        {note && (
          <div role="status" className="flex items-center gap-2 border-b border-border px-4 py-2 text-sm text-text-muted">
            <span className="flex-1">{note}</span>
            {noVoice && <button type="button" onClick={install} className="flex h-12 items-center gap-1 font-semibold text-accent"><Download className="h-4 w-4" aria-hidden />Instalar vozes</button>}
          </div>
        )}
        <div className="flex items-center justify-between px-1">
          <IconButton label="Frase anterior" disabled={!ps?.pos} onClick={() => { void player?.prev(); }}><SkipBack className="h-5 w-5" /></IconButton>
          <IconButton label={playing ? 'Pausar a leitura' : 'Continuar a leitura'} disabled={!be.available || noVoice} onClick={toggle}
            className="bg-accent !text-on-accent active:brightness-90">
            {status === 'loading' ? <LoaderCircle className="h-5 w-5 animate-spin" /> : playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
          </IconButton>
          <IconButton label="Próxima frase" disabled={!ps?.pos} onClick={() => { void player?.next(); }}><SkipForward className="h-5 w-5" /></IconButton>
          <button type="button" aria-label={`Velocidade ${rateLabel(rate)}. ${textoDePlataforma('Toque para mudar', 'Clique para mudar')}`} onClick={() => { void setRate(nextRate(rate)); }}
            className="h-12 min-w-12 rounded-full px-2 text-sm font-semibold tabular-nums active:bg-surface-2">{rateLabel(rate)}</button>
          <IconButton label="Voz, velocidade e tom" onClick={() => set({ sheet: true })}><SlidersHorizontal className="h-5 w-5" /></IconButton>
          <IconButton label="Fechar a leitura em voz" onClick={stopReading}><X className="h-5 w-5" /></IconButton>
        </div>
        <p className="sr-only" aria-live="polite">{status === 'paused' ? 'Leitura pausada' : status === 'playing' && ps?.pos ? `Lendo a página ${ps.pos.page + 1}` : ''}</p>
      </section>
      <VoiceSheet onInstall={install} />
    </>,
    document.body,
  );
}
