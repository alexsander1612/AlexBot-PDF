/**
 * AlexBot: voz opcional. Usa o mesmo motor de voz do PC que a leitura em voz já usa (core/tts/native.ts) e a
 * mesma voz, velocidade e tom de Ajustes. Sem permissão nova e sem rede. Sem motor de voz, nada fala: quem chama
 * mostra o texto na tela (o balão já mostra sempre).
 */
import { getBackend } from '../../core/tts/native';
import { getSetting } from '../../core/settings';

/** O aparelho tem motor de voz para o AlexBot falar? */
export function vozDoAlexBotDisponivel(): boolean {
  return getBackend().available;
}

/** Fala o texto com a voz do PC. Devolve false se não houver motor ou se ele recusar. */
export async function falarComAlexBot(texto: string): Promise<boolean> {
  const motor = getBackend();
  if (!motor.available) return false;
  try {
    const [voiceId, rate, pitch] = await Promise.all([getSetting('ttsVoice'), getSetting('ttsRate'), getSetting('ttsPitch')]);
    await motor.speak([{ id: 'alexbot', text: texto }], { rate, pitch, voiceId: voiceId || undefined, flush: true });
    return true;
  } catch {
    return false;
  }
}

/** Para a fala do AlexBot (no fechar do balão ou ao trocar de dica). */
export function calarAlexBot(): void {
  const motor = getBackend();
  if (motor.available) void motor.stop().catch(() => undefined);
}
