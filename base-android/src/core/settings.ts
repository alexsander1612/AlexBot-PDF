/**
 * Configurações do app (WP7): leitura e gravação tipadas de `db.settings`, com valores padrão.
 * Use sempre estas funções em vez de ler `db.settings` direto.
 *
 * Fase C (D118/D119): o app só tem tema escuro. A antiga chave `theme` não existe mais em `Settings`; quem ainda a
 * tem gravada no PC é ignorado aqui e ela é apagada na abertura (`limparTemaAntigo` em app/startup.ts).
 * "Reduzir animações": o valor 'sempre' vira o atributo `data-reduzir-animacoes="1"` no <html> (ver mais abaixo).
 * Pastas ignoradas pelo localizador ficam em `db.roots` com kind 'ignored' (o `scanDevice` já as envia ao nativo).
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type RootRow } from './db';
import { sanitizeTtsVoice, sanitizeTtsNumber, sanitizeTtsNoticeSeen } from './tts/prefs';
import { sanitizeApresentadorMostrar, sanitizeApresentadorVoz, sanitizeApresentadorVistas } from '../ui/apresentador/prefs';
export { sanitizeTtsVoice, sanitizeTtsNumber, sanitizeTtsNoticeSeen, TTS_VOICE_MAX } from './tts/prefs';

/** 'sistema' = segue a opção de animações do Android; 'sempre' = reduz mesmo com o Android permitindo. */
export type ReduzirAnimacoes = 'sistema' | 'sempre';
export type DefaultView = 'continuous' | 'single';
export type FilesView = 'lista' | 'grade';

export interface Settings {
  /** Reduzir animações da interface (D119): seguir o sistema (padrão) ou reduzir sempre. */
  reduzirAnimacoes: ReduzirAnimacoes;
  /** Nome gravado como autor (/T) nos comentários. */
  author: string;
  /** Como o PDF abre quando ele ainda não tem modo salvo (`DocumentRow.viewMode`). */
  defaultView: DefaultView;
  /** Abrir os PDFs já no modo noturno. */
  night: boolean;
  /** Leitura em voz (D18): id da voz escolhida ('' = escolher a melhor automaticamente). */
  ttsVoice: string;
  /** Leitura em voz: velocidade (0,5 a 2; 1 = normal). */
  ttsRate: number;
  /** Leitura em voz: tom (0,5 a 2; 1 = normal). */
  ttsPitch: number;
  /** Leitura em voz (A-07): o aviso de privacidade do primeiro "Ouvir" já foi visto e aceito. */
  ttsNoticeSeen: boolean;
  /** Miniaturas automáticas da 1ª página nas listas (F1/DB-3; a fila é da Lia, que só lê esta chave). */
  thumbsAuto: boolean;
  /** Arquivos em lista ou em grade (spec F2 §3; padrão lista, como Google Files e Acrobat). */
  filesView: FilesView;
  /** AlexBot (apresentador): mostrar o personagem em todas as telas (padrão ligado). */
  apresentadorMostrar: boolean;
  /** AlexBot: falar as dicas com a voz do PC (padrão DESLIGADO; sem TTS, só texto). */
  apresentadorVoz: boolean;
  /** AlexBot: telas que já receberam a dica automática nesta instalação. */
  apresentadorVistas: string[];
  /** Boas-vindas: true = não abrir sozinha ao iniciar o app (padrão false: abre; reabilita-se na própria tela). */
  boasVindasOcultar: boolean;
}
export type SettingKey = keyof Settings;

export const DEFAULTS: Readonly<Settings> = Object.freeze({
  reduzirAnimacoes: 'sistema',
  author: 'Eu',
  defaultView: 'continuous',
  night: false,
  ttsVoice: '',
  ttsRate: 1,
  ttsPitch: 1,
  ttsNoticeSeen: false,
  thumbsAuto: true,
  filesView: 'lista',
  apresentadorMostrar: true,
  apresentadorVoz: false,
  apresentadorVistas: [],
  boasVindasOcultar: false,
});

export const AUTHOR_MAX = 64;

/**
 * Corta o texto em no máximo `max` caracteres visíveis sem partir emoji nem letra acentuada composta (G75/T7a).
 * Usa Intl.Segmenter (grafemas) quando existe; senão corta por ponto de código, que nunca deixa surrogate solto.
 */
export function clipText(text: string, max: number): string {
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: 'grapheme' }) => { segment(t: string): Iterable<{ segment: string }> } }).Segmenter;
  if (Seg) {
    let out = '', n = 0;
    for (const { segment } of new Seg(undefined, { granularity: 'grapheme' }).segment(text)) { if (n++ >= max) break; out += segment; }
    return out;
  }
  return Array.from(text).slice(0, max).join('');
}

/** Número da voz entre 0,5 e 2, em passos de 0,05; o que não for número vira 1 (validação em core/tts/prefs.ts). */
const ttsNumber = sanitizeTtsNumber;

/** Valida o que veio do banco; valor estranho vira o padrão. */
const sanitize: { [K in SettingKey]: (v: unknown) => Settings[K] } = {
  reduzirAnimacoes: v => (v === 'sempre' ? 'sempre' : 'sistema'),
  author: v => (typeof v === 'string' && v.trim() ? clipText(v.trim(), AUTHOR_MAX).trim() : DEFAULTS.author),
  defaultView: v => (v === 'single' ? 'single' : 'continuous'),
  night: v => v === true,
  ttsVoice: v => sanitizeTtsVoice(v),
  ttsRate: v => ttsNumber(v),
  ttsPitch: v => ttsNumber(v),
  ttsNoticeSeen: v => sanitizeTtsNoticeSeen(v),
  thumbsAuto: v => v !== false,
  filesView: v => (v === 'grade' ? 'grade' : 'lista'),
  apresentadorMostrar: v => sanitizeApresentadorMostrar(v),
  apresentadorVoz: v => sanitizeApresentadorVoz(v),
  apresentadorVistas: v => sanitizeApresentadorVistas(v),
  boasVindasOcultar: v => v === true,
};

export async function getSetting<K extends SettingKey>(key: K): Promise<Settings[K]> {
  const row = await db.settings.get(key);
  return row === undefined ? DEFAULTS[key] : sanitize[key](row.value);
}

export async function setSetting<K extends SettingKey>(key: K, value: Settings[K]): Promise<void> {
  const v = sanitize[key](value);
  if (key === 'reduzirAnimacoes') applyReduzirAnimacoes(v as ReduzirAnimacoes);
  await db.settings.put({ key, value: v });
}

/** Valor atual (reage a mudanças no banco), função para gravar e se já carregou. */
export function useSetting<K extends SettingKey>(key: K): [Settings[K], (v: Settings[K]) => Promise<void>, boolean] {
  const res = useLiveQuery(async () => ({ row: await db.settings.get(key) }), [key]);
  const value = res?.row === undefined ? DEFAULTS[key] : sanitize[key](res.row.value);
  return [value, (v: Settings[K]) => setSetting(key, v), res !== undefined];
}

/* ---------- reduzir animações (D119) ---------- */
/**
 * Sinal lido pelo movimento (src/ui/movimento) e pelo CSS: `<html data-reduzir-animacoes="1">` quando o usuário ligou
 * "Reduzir animações" em Ajustes. Com o valor 'sistema' o atributo NÃO existe e vale só o `prefers-reduced-motion`.
 * Regra completa: reduzir = html[data-reduzir-animacoes="1"] OU (prefers-reduced-motion: reduce).
 */
export const REDUZIR_ATTR = 'data-reduzir-animacoes';

/** Pura: as animações devem ser reduzidas? `sistemaReduz` = resultado de (prefers-reduced-motion: reduce). */
export function deveReduzirAnimacoes(valor: ReduzirAnimacoes, sistemaReduz: boolean): boolean {
  return valor === 'sempre' || sistemaReduz;
}

/** Põe ou tira o atributo no <html>. Aceita o valor cru do banco (qualquer coisa fora de 'sempre' = seguir o sistema). */
export function applyReduzirAnimacoes(valor: unknown, raiz: Pick<Element, 'setAttribute' | 'removeAttribute'> | null = typeof document === 'undefined' ? null : document.documentElement): void {
  if (!raiz || typeof raiz.setAttribute !== 'function') return;   // sem <html> de verdade (teste, worker): nada a aplicar
  if (sanitize.reduzirAnimacoes(valor) === 'sempre') raiz.setAttribute(REDUZIR_ATTR, '1');
  else raiz.removeAttribute(REDUZIR_ATTR);
}

/** Abertura do app (main.tsx): lê a preferência salva e aplica o atributo. Banco indisponível = segue o sistema. */
export async function iniciarReduzirAnimacoes(): Promise<void> {
  try { applyReduzirAnimacoes(await getSetting('reduzirAnimacoes')); } catch { /* sem banco: fica o padrão */ }
}

/* ---------- pastas ignoradas pelo localizador ---------- */
const ignId = (path: string) => `ignored:${path}`;
const normPath = (p: string) => p.replace(/\/+$/, '');

/** Só caminhos absolutos de pastas reais do PC podem ser ignorados. */
export const canIgnoreFolder = (folder: string) => folder.startsWith('/') && normPath(folder).length > 1;

export async function ignoreFolder(folder: string): Promise<void> {
  const path = normPath(folder);
  if (!canIgnoreFolder(path)) throw new Error('Esta pasta não pode ser ignorada.');
  const existing = await db.roots.where('path').equals(path).first();
  if (existing) { if (existing.kind !== 'ignored') await db.roots.update(existing.id, { kind: 'ignored' }); return; }
  await db.roots.put({ id: ignId(path), path, kind: 'ignored' });
}

export async function unignoreFolder(folder: string): Promise<void> {
  const path = normPath(folder);   // G76: mesma normalização do ignoreFolder ('/x/' e '/x' são a mesma pasta)
  await db.roots.where('path').equals(path).and(r => r.kind === 'ignored').delete();
}

export function useIgnoredFolders(): RootRow[] | undefined {
  return useLiveQuery(() => db.roots.where('kind').equals('ignored').sortBy('path'), []);
}

/** A pasta está dentro de alguma das pastas ignoradas (ou é uma delas)? */
export function isUnderIgnored(folder: string, ignored: readonly string[]): boolean {
  return ignored.some(p => folder === p || folder.startsWith(p + '/'));
}
