/**
 * Vozes do motor do sistema (D18). Puro: testado em tests/tts.test.ts.
 * O nativo já entrega só vozes offline e instaladas, ordenadas da melhor para a pior; aqui só se escolhe e se rotula.
 */
export interface VoiceInfo {
  /** nome da voz no motor (ex.: "pt-br-x-afs-local") */
  id: string;
  /** BCP 47 (ex.: "pt-BR") */
  locale: string;
  /** android.speech.tts.Voice.QUALITY_* (100 a 500) */
  quality: number;
  /** android.speech.tts.Voice.LATENCY_* (100 a 500; menor é melhor) */
  latency: number;
  /** sempre false: voz que precisa de rede nunca chega aqui */
  network?: boolean;
}

/** Ordem de preferência: país igual ao pedido, depois qualidade maior, latência menor e nome. */
export function rankVoices(list: readonly VoiceInfo[], lang = 'pt-BR'): VoiceInfo[] {
  const [l, c] = lang.toLowerCase().split('-');
  const score = (v: VoiceInfo) => {
    const [vl, vc] = v.locale.toLowerCase().split(/[-_]/);
    return (vl === l ? 2 : 0) + (c && vc === c ? 1 : 0);
  };
  return list.filter(v => !v.network && v.locale.toLowerCase().split(/[-_]/)[0] === l)
    .sort((a, b) => score(b) - score(a) || b.quality - a.quality || a.latency - b.latency || a.id.localeCompare(b.id));
}

/** A voz salva pelo usuário, se ainda existir e for offline; senão a melhor. undefined = nenhuma voz serve. */
export function pickVoice(list: readonly VoiceInfo[], saved: string | undefined, lang = 'pt-BR'): VoiceInfo | undefined {
  const ranked = rankVoices(list, lang);
  return (saved && ranked.find(v => v.id === saved)) || ranked[0];
}

export function qualityLabel(q: number): string {
  if (q >= 500) return 'Qualidade muito alta';
  if (q >= 400) return 'Qualidade alta';
  if (q >= 300) return 'Qualidade normal';
  return 'Qualidade básica';
}

export function localeLabel(locale: string): string {
  const t = locale.toLowerCase().replace('_', '-');
  if (t === 'pt-br') return 'Português do Brasil';
  if (t === 'pt-pt') return 'Português de Portugal';
  if (t.startsWith('pt')) return 'Português';
  return locale;
}

/** "Voz 2 · Português do Brasil · Qualidade alta" (os nomes do motor são códigos, não servem para gente). */
export function voiceLabel(v: VoiceInfo, index: number): string {
  return `Voz ${index + 1} · ${localeLabel(v.locale)} · ${qualityLabel(v.quality)}`;
}

/** Velocidades oferecidas na barra (toque alterna). */
export const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;
export function nextRate(r: number): number {
  const k = RATES.findIndex(x => x > r + 0.001);
  return k < 0 ? RATES[0] : RATES[k];
}
export const rateLabel = (r: number) => `${r.toLocaleString('pt-BR', { minimumFractionDigits: r % 1 ? 1 : 0, maximumFractionDigits: 2 })}×`;
