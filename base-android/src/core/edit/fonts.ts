/**
 * Fontes para texto escrito no PDF (campos de formulário, data, texto livre). Dono: WP3.
 *
 * - Texto que cabe em WinAnsi (todo o português cabe) → Helvetica padrão (StandardFonts): não embute nada, arquivo pequeno.
 * - Texto com caractere fora do WinAnsi → fonte embutida com @pdf-lib/fontkit e SUBSET (só os glifos usados entram):
 *   1º NotoSans-Regular (OFL; latim estendido, grego, cirílico, vietnamita…);
 *   2º reserva de símbolos = Literata-VF (OFL; reserva de símbolos embutida nos PDFs (não é mais usada na interface, D120)) quando a Noto não tem algum glifo e a
 *      reserva tem todos (ex.: "≥ ≤ ≠ → ← ↑ ↓ ≈ ∞", que a Noto Sans não traz). É uma fonte variável: o subset do fontkit grava só
 *      o desenho padrão (peso 400) e deixa de fora fvar/gvar/HVAR, então o PDF recebe uma TrueType estática comum.
 *      (Trocou a LiberationSans 1.07.4 de public/fonts, cuja licença não era a OFL mostrada; etapa 2 da D88.)
 *   Se nenhuma cobre tudo, usa a que cobre mais (o que faltar sai como caixa vazia, nunca derruba a gravação).
 *
 * Bytes das fontes, sempre sem rede externa:
 * - testes: setFontBytes(bytes, arquivo?) injeta;
 * - node: lê do disco (public/fonts);
 * - app (worker/janela): fetch do arquivo local do próprio app em `fonts/` (CSP connect-src 'self').
 *
 * Núcleo puro: roda no worker de edição e no node (imports relativos com .ts, só `import type` para tipos).
 */
import { StandardFonts } from '@cantoo/pdf-lib';
import type { PDFDocument, PDFFont } from '@cantoo/pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { isWinAnsi } from '../pdf/winansi.ts';
import { urlDeFonteAceita } from '../fontes-app.ts';

export const NOTO_FILE = 'NotoSans-Regular.ttf';
/** 2ª fonte embutível: reserva para os símbolos que a Noto Sans não tem. */
export const SYMBOLS_FILE = 'Literata-VF.ttf';
/** Ordem de preferência das fontes embutidas. */
export const EMBED_FILES = [NOTO_FILE, SYMBOLS_FILE] as const;
export type EmbedFile = (typeof EMBED_FILES)[number];

const isControl = (c: number) => c === 0x0a || c === 0x0d || c === 0x09;

/** Fonte única do critério WinAnsi (ata 1, D1/D5): reexportado daqui para quem já usa fonts.ts. */
export { isWinAnsi };

const injected = new Map<EmbedFile, Uint8Array>();
const loading = new Map<EmbedFile, Promise<Uint8Array>>();
let baseOverride: string | null = null;

/** Injeta os bytes de uma fonte (testes); null limpa. Padrão: NotoSans. */
export function setFontBytes(bytes: Uint8Array | null, file: EmbedFile = NOTO_FILE): void {
  if (bytes) injected.set(file, bytes); else injected.delete(file);
  loading.delete(file); parsed.delete(file);
}
/** Troca a URL-base de onde o app busca `fonts/` (padrão: raiz do app). */
export function setFontBase(url: string | null): void { baseOverride = url; loading.clear(); parsed.clear(); }

type G = { process?: { versions?: { node?: string } }; location?: { href: string }; document?: { baseURI: string } };
const g = globalThis as unknown as G;

/**
 * Raiz do app. No worker, `location` é a URL do próprio worker: em build ele fica em `<raiz>/assets/…`,
 * no servidor de desenvolvimento em `<raiz>/src/core/edit/…`. Na janela, document.baseURI já é a raiz.
 */
function appBase(): string {
  if (baseOverride) return baseOverride;
  if (g.document?.baseURI) return g.document.baseURI;
  const href = g.location?.href ?? '';
  return href.replace(/[?#].*$/, '').replace(/\/(assets|src)\/.*$/, '/');
}

async function readBytes(file: EmbedFile): Promise<Uint8Array> {
  const inj = injected.get(file);
  if (inj) return inj;
  if (g.process?.versions?.node && !g.document) {
    // Caminhos montados em tempo de execução para o Vite não empacotar o arquivo nem o módulo do node.
    const fsName = 'node:fs/promises';
    const fs = (await import(/* @vite-ignore */ fsName)) as { readFile(u: URL): Promise<Uint8Array> };
    const rel = ['..', '..', '..', 'public', 'fonts', file].join('/');
    return new Uint8Array(await fs.readFile(new URL(rel, import.meta.url)));
  }
  // A9 (Lia): no Electron a página é file:; urlDeFonteAceita deixa passar só as fontes empacotadas (lista fixa).
  const url = new URL(`fonts/${file}`, appBase());
  if (!urlDeFonteAceita(url, file, EMBED_FILES)) throw new Error('Não foi possível localizar as fontes do app.');
  const res = await fetch(url.href);
  if (!res.ok) throw new Error('Não foi possível carregar a fonte para acentos e símbolos.');
  return new Uint8Array(await res.arrayBuffer());
}

/** Bytes de uma fonte embutível (lidos uma vez e guardados em memória). */
export function fontBytes(file: EmbedFile = NOTO_FILE): Promise<Uint8Array> {
  let p = loading.get(file);
  if (!p) {
    p = readBytes(file);
    loading.set(file, p);
    p.catch(() => loading.delete(file));
  }
  return p;
}

/* cobertura de glifos, para escolher entre a Noto e a reserva de símbolos */
type FkFont = { hasGlyphForCodePoint(cp: number): boolean };
const parsed = new Map<EmbedFile, Promise<FkFont>>();
function fkFont(file: EmbedFile): Promise<FkFont> {
  let p = parsed.get(file);
  if (!p) {
    p = fontBytes(file).then(b => (fontkit as unknown as { create(b: Uint8Array): FkFont }).create(b));
    parsed.set(file, p);
    p.catch(() => parsed.delete(file));
  }
  return p;
}
/** Quantos caracteres do texto a fonte NÃO tem. */
async function missing(file: EmbedFile, text: string): Promise<number> {
  const f = await fkFont(file);
  let n = 0;
  for (const ch of new Set(text)) { const c = ch.codePointAt(0)!; if (!isControl(c) && c !== 0x20 && !f.hasGlyphForCodePoint(c)) n++; }
  return n;
}
/** A fonte embutível que melhor cobre o texto (na ordem de preferência; empate fica com a primeira). */
export async function pickEmbedFile(text: string): Promise<EmbedFile> {
  let best: EmbedFile = EMBED_FILES[0], bestMiss = Infinity;
  for (const file of EMBED_FILES) {
    const m = await missing(file, text);
    if (m === 0) return file;
    if (m < bestMiss) { best = file; bestMiss = m; }
  }
  return best;
}

const perDoc = new WeakMap<PDFDocument, { helv?: PDFFont; embedded: Map<EmbedFile, Promise<PDFFont>> }>();
const cacheOf = (doc: PDFDocument) => {
  let c = perDoc.get(doc);
  if (!c) { c = { embedded: new Map() }; perDoc.set(doc, c); }
  return c;
};

/** Fonte embutida (subset) neste documento; uma só vez por documento e arquivo. */
export function embeddedFor(doc: PDFDocument, file: EmbedFile = NOTO_FILE): Promise<PDFFont> {
  const c = cacheOf(doc);
  let p = c.embedded.get(file);
  if (!p) {
    p = (async () => {
      doc.registerFontkit(fontkit);
      return doc.embedFont(await fontBytes(file), { subset: true });
    })();
    c.embedded.set(file, p);
    p.catch(() => c.embedded.delete(file));
  }
  return p;
}

/** Helvetica padrão neste documento; uma só vez por documento. */
export async function helveticaFor(doc: PDFDocument): Promise<PDFFont> {
  const c = cacheOf(doc);
  c.helv ??= await doc.embedFont(StandardFonts.Helvetica);
  return c.helv;
}

/** A fonte certa para escrever `text` neste documento: Helvetica se cabe em WinAnsi, senão a embutida que cobre o texto. */
export async function fontFor(doc: PDFDocument, text: string): Promise<PDFFont> {
  return isWinAnsi(text) ? helveticaFor(doc) : embeddedFor(doc, await pickEmbedFile(text));
}
