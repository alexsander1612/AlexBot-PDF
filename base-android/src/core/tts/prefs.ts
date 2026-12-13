/**
 * Leitura em voz (D18): validação pura das chaves de configuração da voz (ttsVoice, ttsRate, ttsPitch, ttsNoticeSeen).
 * Fica aqui, sem Dexie nem React, para o tests/tts.test.ts poder testar; core/settings.ts usa e reexporta estas funções.
 */

/** Tamanho máximo do id da voz. No Android é o nome da voz; no navegador é o voiceURI (pode ter espaço e parênteses). */
export const TTS_VOICE_MAX = 256;

/**
 * Caracteres proibidos no id da voz: controle (C0, DEL, C1), separadores de linha/parágrafo e marcas de direção
 * do texto (que podem disfarçar o nome na tela). Surrogates soltos são recusados à parte.
 */
const BAD_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/;
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

/** Id da voz salvo: texto de 1 a TTS_VOICE_MAX caracteres, sem caracteres de controle e não só espaços. Senão '' (= automática). */
export function sanitizeTtsVoice(v: unknown): string {
  if (typeof v !== 'string' || v.length === 0 || v.length > TTS_VOICE_MAX) return '';
  if (!v.trim() || BAD_CHARS.test(v) || LONE_SURROGATE.test(v)) return '';
  return v;
}

/** Velocidade ou tom: entre 0,5 e 2, em passos de 0,05; o que não for número vira 1. */
export function sanitizeTtsNumber(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(2, Math.max(0.5, v)) * 20) / 20 : 1;
}

/** Aviso de privacidade do "Ouvir" (A-07) já visto: só `true` conta. */
export const sanitizeTtsNoticeSeen = (v: unknown): boolean => v === true;
