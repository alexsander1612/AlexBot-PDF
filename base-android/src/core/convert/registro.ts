/**
 * Fase C (C01, Bento): REGISTRO de leitores, escritores, fontes de páginas e do analisador.
 *
 * Para acrescentar um formato: UMA linha numa das tabelas abaixo, apontando para o módulo que exporta o objeto
 * pronto (`export const leitor: Leitor = {...}`, `export const escritor: Escritor = {...}`). Ex.:
 *   docx: () => import('./leitores/docx.ts').then(m => m.leitor),
 * Os imports são dinâmicos: cada biblioteca pesada entra só quando o formato é pedido.
 *
 * Hoje as tabelas estão VAZIAS de propósito: os módulos ainda não existem (C02, C04, C05...). Com a tabela vazia,
 * qualquer formato dá NAO_SUPORTADO, sem quebrar o build.
 */
import type { Analisador, Escritor, FonteDePaginas, FormatoEntrada, FormatoSaida, Leitor } from './contrato.ts';
import { ConvertError } from './erros.ts';
import type { DepsWorker } from './nucleo.ts';
import type { Decodificar } from './ctx.ts';
import type { BibliotecaPdfJs } from './pdf/extrair.ts';
import { FONTES_CARLITO, urlDeFonteAceita } from '../fontes-app.ts';

/** Leitores (WORKER): bytes → DocModel. */
export const LEITORES: Partial<Record<FormatoEntrada, () => Promise<Leitor>>> = {
  docx: () => import('./leitores/docx.ts').then(m => m.leitor),
  odt: () => import('./leitores/odt.ts').then(m => m.leitor),
  rtf: () => import('./leitores/rtf.ts').then(m => m.leitor),
  doc: () => import('./leitores/doc.ts').then(m => m.leitor),
  xlsx: () => import('./leitores/planilha.ts').then(m => m.leitorXlsx),
  xls: () => import('./leitores/planilha.ts').then(m => m.leitorXls),
  ods: () => import('./leitores/planilha.ts').then(m => m.leitorOds),
  csv: () => import('./leitores/csv.ts').then(m => m.leitor),
  jpg: () => import('./leitores/imagem.ts').then(m => m.criarLeitorImagem('jpg')),
  png: () => import('./leitores/imagem.ts').then(m => m.criarLeitorImagem('png')),
  webp: () => import('./leitores/imagem.ts').then(m => m.criarLeitorImagem('webp')),
  gif: () => import('./leitores/imagem.ts').then(m => m.criarLeitorImagem('gif')),
  bmp: () => import('./leitores/imagem.ts').then(m => m.criarLeitorImagem('bmp')),
  tiff: () => import('./leitores/tiff.ts').then(m => m.leitor),
  txt: () => import('./leitores/txt.ts').then(m => m.leitor),
  md: () => import('./leitores/md.ts').then(m => m.leitor),
  html: () => import('./leitores/html.ts').then(m => m.leitor),
  epub: () => import('./leitores/epub.ts').then(m => m.leitor),
  pptx: () => import('./leitores/pptx.ts').then(m => m.leitor),
  odp: () => import('./leitores/odp.ts').then(m => m.leitor),
};

/** Escritores (WORKER): DocModel → pedaços. */
export const ESCRITORES: Partial<Record<FormatoSaida, () => Promise<Escritor>>> = {
  pdf: () => import('./compor/pdf.ts').then(m => m.escritor),
  docx: () => import('./escritores/docx.ts').then(m => m.escritor),
  txt: () => import('./escritores/txt.ts').then(m => m.escritor),
  md: () => import('./escritores/md.ts').then(m => m.escritor),
  html: () => import('./escritores/html.ts').then(m => m.escritor),
  rtf: () => import('./escritores/rtf.ts').then(m => m.escritor),
  epub: () => import('./escritores/epub.ts').then(m => m.escritor),
  odt: () => import('./escritores/odt.ts').then(m => m.escritor),
  csv: () => import('./escritores/csv.ts').then(m => m.escritor),
  xlsx: () => import('./escritores/planilha.ts').then(m => m.escritorXlsx),
  xls: () => import('./escritores/planilha.ts').then(m => m.escritorXls),
  ods: () => import('./escritores/planilha.ts').then(m => m.escritorOds),
  pptx: () => import('./escritores/pptx.ts').then(m => m.escritor),
  odp: () => import('./escritores/odp.ts').then(m => m.escritor),
  jpg: () => import('./escritores/imagem.ts').then(m => m.criarEscritorImagem('jpg')),
  png: () => import('./escritores/imagem.ts').then(m => m.criarEscritorImagem('png')),
  webp: () => import('./escritores/imagem.ts').then(m => m.criarEscritorImagem('webp')),
  tiff: () => import('./escritores/tiff.ts').then(m => m.escritor),
};

/** Fontes de páginas (JANELA): PDF pelo pdf.js (C02), SVG e HEIC (C10). */
export const FONTES_DE_PAGINAS: Partial<Record<FormatoEntrada, () => Promise<FonteDePaginas>>> = {
  pdf: async () => {
    // O engine configura o worker do pdf.js (GlobalWorkerOptions) e as URLs locais de cMaps e fontes padrão.
    const motor = await import('../pdf/engine.ts');
    const biblioteca = await import('pdfjs-dist');
    const { criarFontePdf } = await import('./pdf/extrair.ts');
    const { cMapUrl, standardFontDataUrl } = motor.pdfOptions();
    return criarFontePdf({ biblioteca: biblioteca as BibliotecaPdfJs, cMapUrl, standardFontDataUrl });
  },
  svg: () => import('./leitores/svg.ts').then(m => m.criarFonteSvg()),
  heic: () => import('./leitores/heic.ts').then(m => m.criarFonteHeic()),
};

/** Analisador (WORKER): páginas cruas → conteúdo (fluxo: C04; fixo: pdf/fixo.ts, C08). */
export const ANALISADOR: (() => Promise<Analisador>) | null = () => import('./pdf/fixo.ts').then(m => m.analisador);

/** Decodificador de imagens embutidas (WORKER, C10): WEBP, GIF, BMP e TIFF viram PNG; JPEG e PNG passam direto no ctx. */
export const DECODIFICADOR: Decodificar = async (bytes) => (await import('./imagem/decodificar.ts')).decodificarParaCtx(bytes);

export async function leitorDe(formato: FormatoEntrada): Promise<Leitor> {
  const carregar = LEITORES[formato];
  if (!carregar) throw new ConvertError('NAO_SUPORTADO');
  return carregar();
}

export async function escritorDe(formato: FormatoSaida): Promise<Escritor> {
  const carregar = ESCRITORES[formato];
  if (!carregar) throw new ConvertError('NAO_SUPORTADO');
  return carregar();
}

export async function fonteDePaginas(formato: FormatoEntrada): Promise<FonteDePaginas | null> {
  const carregar = FONTES_DE_PAGINAS[formato];
  return carregar ? carregar() : null;
}

/** Fontes do app (`fonts/`), buscadas como o edit/fonts.ts faz: só arquivo local do próprio app. */
export async function lerFonteDoApp(nome: string): Promise<Uint8Array> {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(nome) || nome.includes('..')) throw new ConvertError('INTERNO');
  const g = globalThis as { document?: { baseURI: string }; location?: { href: string } };
  const base = g.document?.baseURI ?? (g.location?.href ?? '').replace(/[?#].*$/, '').replace(/\/(assets|src)\/.*$/, '/');
  const url = new URL(`fonts/${nome}`, base);
  // A9 (Lia): file: só para as fontes da Carlito empacotadas (lista fixa do compor/fontes.ts).
  if (!urlDeFonteAceita(url, nome, FONTES_CARLITO)) throw new ConvertError('INTERNO');
  const res = await fetch(url.href);
  if (!res.ok) throw new ConvertError('INTERNO');
  return new Uint8Array(await res.arrayBuffer());
}

/** O que o worker precisa para tocar um trabalho. */
export function depsDoWorker(): DepsWorker {
  return {
    leitorDe,
    escritorDe,
    analisadorDe: ANALISADOR ?? undefined,
    lerFonte: lerFonteDoApp,
    decodificar: DECODIFICADOR,
  };
}
