/**
 * AlexBot (Apresentador): validação pura das preferências (Ajustes > AlexBot) e da lista de telas já apresentadas.
 * Fica sem Dexie nem React para o tests/apresentador.test.ts poder testar. core/settings.ts usa e reexporta estas funções.
 *
 * Padrões: "Mostrar o AlexBot" ligado; "Voz do AlexBot" DESLIGADA (a voz é opcional e só fala com o TTS do PC).
 */
import { TELAS_APRESENTADOR, type Tela } from './regras.ts';

/** Quantas telas guardam a marca de "já apresentada" (uma por tela; sobra de nome antigo some sozinha). */
export const APRESENTADAS_MAX = 32;

/** Só `false` desliga o AlexBot: o que não for booleano vale o padrão (ligado). */
export const sanitizeApresentadorMostrar = (v: unknown): boolean => v !== false;

/** Só `true` liga a voz: o padrão é desligado. */
export const sanitizeApresentadorVoz = (v: unknown): boolean => v === true;

/** Lista de telas já apresentadas: só nomes de telas conhecidas, sem repetição, no máximo APRESENTADAS_MAX. */
export function sanitizeApresentadorVistas(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== 'string' || !(TELAS_APRESENTADOR as readonly string[]).includes(x) || out.includes(x)) continue;
    out.push(x);
    if (out.length >= APRESENTADAS_MAX) break;
  }
  return out;
}

/** Marca a tela como já apresentada (pura: devolve uma lista nova). */
export function marcarApresentada(vistas: readonly string[], tela: Tela): string[] {
  return sanitizeApresentadorVistas([...vistas.filter(x => x !== tela), tela].slice(-APRESENTADAS_MAX));
}
