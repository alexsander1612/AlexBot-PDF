/**
 * Fase C (C13, Flora): auxiliares dos leitores de apresentação (PPTX e ODP) → DocModel de forma 'fixo'.
 * Puro: roda no worker e no node. Sem DOM, sem rede.
 *
 * Cada slide vira uma página do tamanho do slide. Caixas de texto e imagens ficam nas posições do slide
 * (herdadas do layout/mestre quando o slide não traz). Formas, gráficos, tabelas, SmartArt e conectores
 * viram aviso CONTEUDO_NAO_SUPORTADO. O documento inteiro leva SLIDE_SIMPLIFICADO (decisão Q4 da D119).
 * Relações externas (URL) nunca são buscadas: viram aviso RECURSO_EXTERNO_IGNORADO.
 */
import type { Caixa, Ctx, DocModel, IdImagem, ImagemDoc, ImagemPosta, Pagina, PaginaFixa, RGB, Trecho } from '../contrato.ts';
import { ConvertError, ehConvertError } from '../erros.ts';
import { FRASES_LIMITE, LIMITES } from '../limites.ts';
import { docVazio } from '../modelo.ts';
import { codificarPng } from '../imagem/png.ts';
import { resolverNoPacote } from '../zip/ler.ts';
import type { ArquivoZip } from '../zip/ler.ts';
import { abrirCfb } from './doc.ts';

/** Maior valor de canal de cor (0 a 255), para converter a cor de 0 a 1 do modelo. */
const MAXIMO_CANAL_COR = 255;
/** 16:9 em pontos (13,333 × 7,5 pol.): o tamanho que o PowerPoint usa quando o arquivo não informa. */
export const SLIDE_PADRAO: Pagina = { largura: 960, altura: 540 };

/** Relação do pacote: o alvo (caminho), o tipo e se é externa (URL, que nunca é buscada). */
export interface Rel { alvo: string; tipo: string; externo: boolean }
/** Caixa em pontos: posição (x, y) e tamanho. */
export interface Retangulo { x: number; y: number; largura: number; altura: number }
/** Rotação que o modelo aceita, em graus (só múltiplos de 90). */
export type Rotacao = 0 | 90 | 180 | 270;
/** Propriedades de texto que o modelo guarda (as que o leitor soube ler). */
export interface Props { tamanho?: number; negrito?: boolean; italico?: boolean; sublinhado?: boolean; riscado?: boolean; cor?: RGB; fonte?: string }

/** Assinatura do contêiner OLE (CFB) dos arquivos de Office antigos ou cifrados. */
const CFB = [0xd0, 0xcf, 0x11, 0xe0];
/** Decodificador UTF-8 estrito: byte inválido gera erro em vez de caractere trocado em silêncio. */
const utf8 = new TextDecoder('utf-8', { fatal: true });

/** Lança INVALIDO com a frase de estrutura. O tipo `never` avisa o TypeScript que a função não volta. */
export function invalido(): never { throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura); }

/** Decodifica XML em UTF-8 estrito. O leitor próprio (sax.ts) recusa DOCTYPE e entidades. */
export function textoUtf8(bytes: Uint8Array): string {
  try { return utf8.decode(bytes); } catch { return invalido(); }
}

/** Contêiner OLE: é arquivo cifrado (PROTEGIDO) ou não é apresentação (INVALIDO). Nunca tenta abrir a senha. */
export function recusarOle(bytes: Uint8Array): void {
  if (bytes.length >= 4 && CFB.every((b, i) => bytes[i] === b)) {
    let cifrado = false;
    try { const cfb = abrirCfb(bytes); cifrado = cfb.existe('EncryptionInfo') || cfb.existe('EncryptedPackage'); }
    catch { cifrado = false; }
    throw new ConvertError(cifrado ? 'PROTEGIDO' : 'INVALIDO');
  }
}

/** Teto de slides por arquivo (o mesmo das páginas de texto). */
export function conferirQuantidade(n: number): void {
  if (n > LIMITES.paginas.texto) throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.paginasDemais(LIMITES.paginas.texto));
}

/** Acervo do documento: imagens guardadas no modelo, cache por origem e fundos de cor já criados. */
export interface Acervo {
  ctx: Ctx;
  imagens: Map<IdImagem, ImagemDoc>;
  cache: Map<string, ImagemDoc>;
  fundos: Map<string, ImagemDoc>;
}
/** Acervo vazio para um documento: mapa de imagens, cache por origem e mapa de fundos de cor. */
export function novoAcervo(ctx: Ctx): Acervo {
  return { ctx, imagens: new Map(), cache: new Map(), fundos: new Map() };
}

/**
 * Imagem de uma relação do pacote. Relação externa, caminho que sai do pacote ou parte que falta viram aviso
 * (nunca erro): o slide segue sem a imagem. Formato que o app não decodifica também vira aviso.
 */
export async function imagemDeRel(a: Acervo, zip: ArquivoZip, base: string, rel: Rel | undefined): Promise<ImagemDoc | undefined> {
  if (!rel || rel.externo) { a.ctx.aviso('RECURSO_EXTERNO_IGNORADO'); return undefined; }
  const chave = `${base}\u0000${rel.alvo}`;
  const achada = a.cache.get(chave);
  if (achada) return achada;
  let caminho: string;
  try { caminho = resolverNoPacote(base, rel.alvo); }
  catch (err) {
    if (ehConvertError(err) && err.codigo === 'INVALIDO') { a.ctx.aviso('RECURSO_EXTERNO_IGNORADO'); return undefined; }
    throw err;
  }
  if (!zip.tem(caminho)) { a.ctx.aviso('CONTEUDO_NAO_SUPORTADO'); return undefined; }
  let bytes: Uint8Array;
  try { bytes = zip.ler(caminho, { maximo: LIMITES.imagem.bytes, conferir: a.ctx.conferir }); }
  catch (err) {
    if (ehConvertError(err) && err.codigo === 'INVALIDO') { a.ctx.aviso('RECURSO_EXTERNO_IGNORADO'); return undefined; }
    throw err;
  }
  let img: ImagemDoc;
  try { img = await a.ctx.imagem(bytes); }
  catch (err) {
    if (ehConvertError(err) && err.codigo === 'NAO_SUPORTADO') { a.ctx.aviso('CONTEUDO_NAO_SUPORTADO'); return undefined; }
    throw err;
  }
  a.imagens.set(img.id, img);
  a.cache.set(chave, img);
  return img;
}

/** Fundo de cor sólida: um PNG 1×1 da cor, guardado como imagem (o modelo fixo só aceita imagem de fundo). */
export async function fundoCor(a: Acervo, cor: RGB): Promise<IdImagem> {
  const r = Math.round(cor[0] * MAXIMO_CANAL_COR), g = Math.round(cor[1] * MAXIMO_CANAL_COR), b = Math.round(cor[2] * MAXIMO_CANAL_COR);
  const chave = `${r},${g},${b}`;
  let img = a.fundos.get(chave);
  if (!img) {
    img = await a.ctx.imagem(codificarPng(1, 1, 3, Uint8Array.of(r, g, b)));
    a.imagens.set(img.id, img);
    a.fundos.set(chave, img);
  }
  return img.id;
}

/** Graus (qualquer valor) para a rotação que o modelo aceita. Fora de 90 em 90 vira 0. */
export function rotacaoDe(graus: number): Rotacao {
  const d = ((Math.round(graus) % 360) + 360) % 360;
  return d === 90 || d === 180 || d === 270 ? d : 0;
}

/** Trecho do modelo a partir do texto e das propriedades. Só entram as propriedades que foram informadas. */
export function trecho(texto: string, p: Props): Trecho {
  const t: Trecho = { texto };
  if (p.tamanho !== undefined) t.tamanho = p.tamanho;
  if (p.negrito !== undefined) t.negrito = p.negrito;
  if (p.italico !== undefined) t.italico = p.italico;
  if (p.sublinhado !== undefined) t.sublinhado = p.sublinhado;
  if (p.riscado !== undefined) t.riscado = p.riscado;
  if (p.cor !== undefined) t.cor = p.cor;
  if (p.fonte !== undefined) t.fonte = p.fonte;
  return t;
}

/** Diz se alguma linha da caixa tem texto não vazio. */
export function temTexto(linhas: Trecho[][]): boolean {
  return linhas.some(l => l.some(t => t.texto.length > 0));
}

/** Caixa de texto do modelo: posição, tamanho, linhas e rotação (0 se não informada). */
export function caixaDe(r: Retangulo, linhas: Trecho[][], rotacao: Rotacao = 0): Caixa {
  return { x: r.x, y: r.y, largura: r.largura, altura: r.altura, linhas, rotacao };
}

/** Imagem posta numa página: o id da imagem guardada e a caixa onde ela aparece. */
export function imagemPosta(img: ImagemDoc, r: Retangulo): ImagemPosta {
  return { imagem: img.id, x: r.x, y: r.y, largura: r.largura, altura: r.altura };
}

/** Monta o documento fixo. Os avisos vêm do ctx (o orquestrador os junta). */
export function montarDoc(paginas: PaginaFixa[], a: Acervo, pagina: Pagina, titulo?: string): DocModel {
  const doc = docVazio('fixo', pagina);
  doc.meta = titulo ? { titulo } : {};
  doc.conteudo = { forma: 'fixo', paginas };
  doc.imagens = a.imagens;
  return doc;
}
