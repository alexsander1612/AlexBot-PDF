/**
 * Fase C (C10, Íris): leitor de TIFF no WORKER, com utif2 (4.1.0, já no projeto). Cada página (IFD com imagem) vira uma
 * página FIXA com a imagem, como o leitor de JPG/PNG. Tetos: páginas (LIMITES.paginas.imagem), megapixels por página
 * (recusa acima de 100 MP pelo cabeçalho; reduz acima de 40 MP) e bytes da entrada (antes, em conferirTamanho).
 * Saída das páginas: RGB sobre branco (transparência vira papel), PNG sem perda, via codificarPng (imagem/png.ts).
 */
import UTIF from 'utif2';
import type { IFD, TiffTag } from 'utif2';
import type { Leitor, OpcoesEntrada, Ctx } from '../contrato.ts';
import type { DocModel, PaginaFixa } from '../modelo.ts';
import { docVazio } from '../modelo.ts';
import { ConvertError } from '../erros.ts';
import { FRASES_LIMITE, LIMITES, conferirPaginas, decisaoImagem } from '../limites.ts';
import { reconhecer } from '../formatos.ts';
import { codificarPng } from '../imagem/png.ts';
import { paginaFixaDaImagem } from '../imagem/pagina.ts';
import { reduzirRgb, rgbaParaRgb } from '../imagem/pixels.ts';

/** Largura/altura de uma IFD pelas tags 256 e 257 (sem decodificar os pixels). */
export function dimensoesDaIfd(ifd: IFD): { largura: number; altura: number } | null {
  const w = primeiroValorDaTag(ifd.t256);
  const h = primeiroValorDaTag(ifd.t257);
  return typeof w === 'number' && typeof h === 'number' && w > 0 && h > 0 ? { largura: w, altura: h } : null;
}

/**
 * Primeiro valor de uma tag do IFD (o UTIF guarda cada tag como vetor). Valor solto (número) não tem o primeiro item:
 * devolve undefined, como o acesso `?.[0]` que havia antes.
 */
function primeiroValorDaTag(v: TiffTag | number | Uint8Array | undefined): number | undefined {
  if (typeof v !== 'object') return undefined;
  const x = v[0];
  return typeof x === 'number' ? x : undefined;
}

/**
 * ArrayBuffer que cobre exatamente os bytes da entrada. Como faz: se a visão já começa em 0 e cobre o buffer inteiro,
 * reaproveita o buffer; senão copia só os bytes da visão, para o UTIF não ler lixo de fora dela.
 */
function comoBuffer(b: Uint8Array): ArrayBuffer {
  return b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? (b.buffer as ArrayBuffer) : (b.slice().buffer as ArrayBuffer);
}

/** Tags cujo valor aponta para IFDs filhas que o UTIF percorre sozinho: SubIFDs (330), Exif (34665) e GPS (34853). */
const TAGS_FILHAS = new Set([330, 34665, 34853]);
/** Níveis de IFD filha dentro de IFD filha (o UTIF não limita). */
const PROFUNDIDADE_FILHAS = 8;
/** IFDs filhas no arquivo inteiro. */
const FILHAS_MAX = 1024;

/**
 * Percorre as IFDs só pelos ponteiros, antes de UTIF.decode (que é síncrono e não tem teto próprio). Conta:
 * - a cadeia principal (ponteiro "próxima IFD" no fim de cada IFD): passar de LIMITES.paginas.imagem vira PAGINAS_DEMAIS;
 * - as filhas (tags TAGS_FILHAS): o UTIF as segue sem limite e a mesma IFD pode ser apontada várias vezes, o que
 *   cresce de forma exponencial. Aqui, filhas têm profundidade e quantidade limitadas.
 * Qualquer offset repetido (laço ou IFD compartilhada), offset fora do arquivo ou tipo de ponteiro que não é IFD
 * vira INVALIDO. Cada IFD é visitada uma vez, então o custo é linear no tamanho do arquivo.
 */
export function conferirCadeiaDeIfds(buf: ArrayBuffer): void {
  const invalido = (): never => { throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura); };
  if (buf.byteLength < 8) invalido();
  const dv = new DataView(buf);
  const marca = String.fromCharCode(dv.getUint8(0), dv.getUint8(1));
  if (marca !== 'II' && marca !== 'MM') invalido();
  const le = marca === 'II';
  const visitados = new Set<number>();
  let filhas = 0;

  /** Confere uma IFD e as filhas que ela aponta. Devolve o ponteiro da próxima IFD (0 quando acaba). */
  const conferir = (off: number, profundidade: number): number => {
    if (off < 8 || off + 2 > buf.byteLength) invalido();         // fora do arquivo
    if (visitados.has(off)) invalido();                          // laço, ou IFD apontada duas vezes
    visitados.add(off);
    const entradas = dv.getUint16(off, le);
    const prox = off + 2 + entradas * 12;
    if (prox + 4 > buf.byteLength) invalido();
    for (let i = 0; i < entradas; i++) {
      const e = off + 2 + i * 12;
      if (!TAGS_FILHAS.has(dv.getUint16(e, le))) continue;
      if (profundidade >= PROFUNDIDADE_FILHAS) invalido();
      const tipo = dv.getUint16(e + 2, le);
      if (tipo !== 4 && tipo !== 13) invalido();                // ponteiro de IFD é LONG ou IFD
      const qtd = dv.getUint32(e + 4, le);
      if (qtd > FILHAS_MAX) invalido();
      // Um valor cabe no próprio campo (até 4 bytes); mais que isso fica num vetor apontado pelo campo.
      const base = qtd <= 1 ? e + 8 : dv.getUint32(e + 8, le);
      if (qtd > 1 && base + qtd * 4 > buf.byteLength) invalido();
      for (let k = 0; k < qtd; k++) {
        if (++filhas > FILHAS_MAX) invalido();
        conferir(dv.getUint32(base + 4 * k, le), profundidade + 1);   // a filha não tem "próxima": o UTIF não segue
      }
    }
    return dv.getUint32(prox, le);
  };

  let n = 0;
  let off = dv.getUint32(4, le);
  while (off !== 0) {
    if (++n > LIMITES.paginas.imagem) conferirPaginas(n, 'imagem');
    off = conferir(off, 0);
  }
}

/** Leitor de TIFF registrado no roteador. Como faz: confere a cadeia de IFDs antes do UTIF, decodifica, refaz cada página com imagem em RGB sobre branco (reduzindo se passar do teto), grava PNG e monta uma página fixa por imagem. */
export const leitor: Leitor = {
  formato: 'tiff',
  reconhece: (inicio, nome) => reconhecer(inicio, nome) === 'tiff',
  async ler(bytes: Uint8Array, _opcoes: OpcoesEntrada, ctx: Ctx): Promise<DocModel> {
    ctx.conferir();
    const buf = comoBuffer(bytes);
    conferirCadeiaDeIfds(buf);                                   // antes do UTIF: ele não para sozinho num laço
    let ifds: IFD[];
    try {
      ifds = UTIF.decode(buf);
    } catch {
      throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura);
    }
    const comImagem = ifds.filter(f => dimensoesDaIfd(f) !== null);
    if (comImagem.length === 0) throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura);
    conferirPaginas(comImagem.length, 'imagem');
    const doc = docVazio('fixo');
    if (doc.conteudo.forma !== 'fixo') throw new ConvertError('INTERNO');
    for (let i = 0; i < comImagem.length; i++) {
      ctx.conferir();
      await ctx.ceder();
      const ifd = comImagem[i];
      const dim = dimensoesDaIfd(ifd)!;
      const decisao = decisaoImagem(dim.largura, dim.altura);
      if (decisao === 'recusar') throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.imagemGrande);
      UTIF.decodeImage(buf, ifd);
      const rgba = UTIF.toRGBA8(ifd);
      let rgb = rgbaParaRgb(rgba, dim.largura, dim.altura);
      let w = dim.largura, h = dim.altura;
      if (decisao === 'reduzir') ({ rgb, largura: w, altura: h } = reduzirRgb(rgb, w, h, LIMITES.imagem.megapixels));
      const png = codificarPng(w, h, 3, rgb);
      const img = await ctx.imagem(png, 'tiff');
      const pagina: PaginaFixa = paginaFixaDaImagem(img.id, img.largura, img.altura);
      doc.conteudo.paginas.push(pagina);
      doc.imagens.set(img.id, img);
      ctx.progresso(i + 1, comImagem.length);
    }
    ctx.paginas(comImagem.length);
    return doc;
  },
};
