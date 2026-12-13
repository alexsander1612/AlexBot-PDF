/**
 * Ajustes da leitura em voz (D18): voz (automática = a melhor instalada e offline), velocidade e tom.
 * Só aparecem vozes que funcionam sem internet; atalho para instalar vozes melhores no Android.
 */
import { useEffect, useRef, useState } from 'react';
import { Check, Download, LoaderCircle } from 'lucide-react';
import clsx from 'clsx';
import { Capacitor } from '@capacitor/core';
import { Sheet, Button } from '../../ui/primitives';
import { textoDePlataforma } from '../../ui/plataforma.ts';
import { RATE, PITCH } from '../../core/tts/player';
import { voiceLabel, rateLabel } from '../../core/tts/voices';
import { useTts, chooseVoice, setRate, setPitch, loadVoices } from './store';

/** Controle deslizante que só aplica ao soltar (cada mudança recomeça a frase atual). */
function Slider({ id, label, value, min, max, onCommit, format }: {
  id: string; label: string; value: number; min: number; max: number; onCommit(v: number): void; format(v: number): string;
}) {
  const [v, setV] = useState(value);
  const t = useRef<number>();
  useEffect(() => { setV(value); }, [value]);
  useEffect(() => () => clearTimeout(t.current), []);
  const change = (x: number) => {
    setV(x);
    clearTimeout(t.current);
    t.current = window.setTimeout(() => onCommit(x), 450);
  };
  return (
    <div className="px-4 py-2">
      <div className="flex items-center justify-between text-sm">
        <label htmlFor={id} className="font-medium">{label}</label>
        <span className="tabular-nums text-text-muted">{format(v)}</span>
      </div>
      <input id={id} type="range" min={min} max={max} step={0.05} value={v} onChange={e => change(Number(e.target.value))}
        className="h-12 w-full accent-accent" aria-valuetext={format(v)} />
    </div>
  );
}

export default function VoiceSheet({ onInstall }: { onInstall(): void }) {
  const open = useTts(s => s.sheet);
  const voices = useTts(s => s.voices);
  const status = useTts(s => s.voicesStatus);
  const voice = useTts(s => s.voice);
  const chosen = useTts(s => s.voiceChosen);
  const opts = useTts(s => s.ps?.opts);
  const set = useTts(s => s.set);
  const android = Capacitor.getPlatform() === 'android';

  // ao abrir, relê as vozes (o usuário pode ter instalado alguma nas configurações)
  useEffect(() => { if (open) void loadVoices(); }, [open]);

  const tone = (p: number) => (Math.abs(p - 1) < 0.001 ? 'Normal' : p < 1 ? `Mais grave (${p.toFixed(2).replace('.', ',')})` : `Mais agudo (${p.toFixed(2).replace('.', ',')})`);

  return (
    <Sheet open={open} onClose={() => set({ sheet: false })} title="Leitura em voz">
      <div className="max-h-[70vh] overflow-auto">
        <h3 className="px-4 pt-2 text-sm font-semibold text-text-muted">Voz</h3>
        {status === 'loading' && !voices.length && (
          <p className="flex items-center gap-2 px-4 py-3 text-sm text-text-muted" aria-busy="true"><LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />Procurando vozes…</p>
        )}
        {status === 'error' && <p role="alert" className="px-4 py-3 text-sm text-danger">Não foi possível consultar as vozes do PC.</p>}
        {status === 'ready' && !voices.length && (
          <p className="px-4 py-3 text-sm text-text-muted">{textoDePlataforma('Nenhuma voz instalada funciona sem internet neste idioma. Instale uma voz nas configurações do PC (no Google: “Fazer o download de dados de voz”).', 'Nenhuma voz instalada funciona sem internet neste idioma. Instale uma voz nas Configurações do Windows, na parte de fala ou voz.')}</p>
        )}
        {voices.length > 0 && (
          <div role="radiogroup" aria-label="Voz">
            <VoiceRow checked={!chosen} title="Automática" sub={voice ? `A melhor instalada: ${voiceLabel(voice, voices.indexOf(voice))}` : 'A melhor voz instalada'} onPick={() => { void chooseVoice(''); }} />
            {voices.map((v, i) => (
              <VoiceRow key={v.id} checked={chosen && voice?.id === v.id} title={voiceLabel(v, i)} onPick={() => { void chooseVoice(v.id); }} />
            ))}
          </div>
        )}
        <p className="px-4 pb-2 pt-1 text-xs text-text-muted">Só aparecem vozes que funcionam sem internet: o texto do documento não sai do PC.</p>
        {android && (
          <div className="px-4 pb-2">
            <Button variant="secondary" size="sm" icon={<Download className="h-4 w-4" />} onClick={onInstall}>Instalar vozes melhores</Button>
            <p className="pt-1 text-xs text-text-muted">{textoDePlataforma('Abre as configurações de voz do Android. ', 'Veja as vozes instaladas neste PC. ')}Vozes de “qualidade alta” soam mais naturais.</p>
          </div>
        )}

        <h3 className="px-4 pt-3 text-sm font-semibold text-text-muted">Ritmo</h3>
        <Slider id="tts-rate" label="Velocidade" value={opts?.rate ?? 1} min={RATE.min} max={RATE.max} format={rateLabel} onCommit={x => { void setRate(x); }} />
        <Slider id="tts-pitch" label="Tom" value={opts?.pitch ?? 1} min={PITCH.min} max={PITCH.max} format={tone} onCommit={x => { void setPitch(x); }} />
      </div>
    </Sheet>
  );
}

function VoiceRow({ checked, title, sub, onPick }: { checked: boolean; title: string; sub?: string; onPick(): void }) {
  return (
    <button type="button" role="radio" aria-checked={checked} onClick={onPick}
      className={clsx('flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left active:bg-surface', checked && 'text-accent')}>
      <span className="flex h-5 w-5 items-center justify-center" aria-hidden>{checked && <Check className="h-5 w-5" />}</span>
      <span className="flex-1">
        <span className="block text-base">{title}</span>
        {sub && <span className="block text-xs text-text-muted">{sub}</span>}
      </span>
    </button>
  );
}
