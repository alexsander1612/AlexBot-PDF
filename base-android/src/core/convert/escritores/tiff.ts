/**
 * Fase C (C10, Íris): escritor de TIFF MULTIPÁGINA, escrito à mão. RGB de 8 bits por canal, compressão Deflate
 * (tag 259 = 8, zlib do fflate), uma tira por página, tags 256..296 mínimas, resolução 72 ppp.
 * Layout: cabeçalho, as tiras de todas as páginas em sequência e, no fim, as IFDs encadeadas (o ponteiro de cada
 * IFD aponta para a próxima). Assim nada precisa ser regravado depois de escrito.
 * Forma: fixa. Um arquivo só: `nome.tiff`. Limite de páginas: LIMITES.paginas.imagem.
 */
import { zlibSync } from 'fflate';
import type { Ctx, Escritor, OpcoesSaida, Saida } from '../contrato.ts';
import type { DocModel } from '../modelo.ts';
import { ConvertError } from '../erros.ts';
import { conferirPaginas, LIMITES } from '../limites.ts';
import { cedo, passo } from './comum.ts';
import { rasterizarNoNavegador, type RasterizarPagina } from './render.ts';

/** Uma página já comprimida: tamanho em pixels e os bytes da tira comprimida (zlib). */
export interface PaginaTiffComprimida { largura: number; altura: number; comprimido: Uint8Array }

/** Número mágico do TIFF clássico (cabeçalho bytes 2 e 3): identifica o formato. */
const MAGIA_TIFF = 42;
/** Nível de compressão zlib (0 a 9): 6 é o equilíbrio padrão entre tamanho e tempo. */
const NIVEL_ZLIB = 6;
/** Resolução de cada página (pontos por polegada), gravada nas tags XResolution e YResolution. */
const RESOLUCAO_PPP = 72;

const TAMANHO_IFD = 2 + 13 * 12 + 4;           // contagem, 13 entradas, ponteiro da próxima
const TAMANHO_EXTRA = 6 + 8 + 8;               // BitsPerSample (3 SHORT), XResolution, YResolution
const BLOCO = TAMANHO_IFD + TAMANHO_EXTRA;     // 184 bytes por página, depois das tiras

/** Comprime cada página (zlib) e monta o TIFF inteiro (para testes). */
export async function montarTiff(paginas: { largura: number; altura: number; rgb: Uint8Array }[]): Promise<Uint8Array> {
  return montarTiffComprimido(paginas.map(p => ({ largura: p.largura, altura: p.altura, comprimido: zlibSync(p.rgb, { level: NIVEL_ZLIB }) })));
}

/**
 * Escreve o TIFF a partir das tiras já comprimidas (zlib), EM PEDAÇOS: cabeçalho, tiras e IFDs saem em sequência,
 * sem montar um arquivo inteiro na memória. Os ponteiros (cabeçalho, próxima IFD) já são conhecidos porque o
 * tamanho de cada tira é o da compressão feita antes. Puro (o `emitir` é quem grava).
 */
export async function escreverTiff(paginas: PaginaTiffComprimida[], emitir: (pedaco: Uint8Array) => Promise<void>): Promise<void> {
  if (paginas.length === 0) throw new ConvertError('INTERNO');
  const offsets: number[] = [];
  let fimTiras = 8;
  for (const p of paginas) { offsets.push(fimTiras); fimTiras += p.comprimido.length; }
  const cabecalho = new Uint8Array(8);
  // 0x49 0x49 ("II"): ordem dos bytes little-endian; depois a magia 42 e o ponteiro da primeira IFD (no fim).
  cabecalho[0] = 0x49; cabecalho[1] = 0x49;
  const cv = new DataView(cabecalho.buffer);
  cv.setUint16(2, MAGIA_TIFF, true);
  cv.setUint32(4, fimTiras, true);
  await emitir(cabecalho);
  for (const p of paginas) await emitir(p.comprimido);
  for (let k = 0; k < paginas.length; k++) await emitir(blocoIfd(paginas[k], offsets[k], fimTiras + k * BLOCO, fimTiras + (k + 1) * BLOCO, k + 1 < paginas.length));
}

/** Bloco de uma página: IFD (13 entradas) mais os valores que não cabem nela (BitsPerSample, XResolution, YResolution). */
function blocoIfd(p: PaginaTiffComprimida, offsetTira: number, base: number, proximo: number, temProxima: boolean): Uint8Array {
  // `base` é o offset ABSOLUTO do bloco no arquivo: os valores que apontam para dentro dele (extras) precisam ser absolutos
  const bloco = new Uint8Array(BLOCO);
  const v = new DataView(bloco.buffer);
  const extraBps = base + TAMANHO_IFD, extraXres = extraBps + 6, extraYres = extraXres + 8;
  const rel = TAMANHO_IFD;                              // onde esses valores são GRAVADOS dentro do bloco
  v.setUint16(rel, 8, true); v.setUint16(rel + 2, 8, true); v.setUint16(rel + 4, 8, true);
  v.setUint32(rel + 6, RESOLUCAO_PPP, true); v.setUint32(rel + 10, 1, true);     // XResolution = 72/1
  v.setUint32(rel + 14, RESOLUCAO_PPP, true); v.setUint32(rel + 18, 1, true);    // YResolution = 72/1
  const entradas: [number, number, number, number][] = [   // [tag, tipo, contagem, valor]; valor absoluto
    [256, 4, 1, p.largura],
    [257, 4, 1, p.altura],
    [258, 3, 3, extraBps],
    [259, 3, 1, 8],
    [262, 3, 1, 2],
    [273, 4, 1, offsetTira],
    [277, 3, 1, 3],
    [278, 4, 1, p.altura],
    [279, 4, 1, p.comprimido.length],
    [282, 5, 1, extraXres],
    [283, 5, 1, extraYres],
    [284, 3, 1, 1],
    [296, 3, 1, 2],
  ];
  v.setUint16(0, entradas.length, true);
  entradas.forEach(([tag, tipo, n, valor], i) => {
    const e = 2 + i * 12;
    v.setUint16(e, tag, true); v.setUint16(e + 2, tipo, true); v.setUint32(e + 4, n, true);
    if (tipo === 3 && n === 1) v.setUint16(e + 8, valor, true);
    else v.setUint32(e + 8, valor, true);
  });
  v.setUint32(2 + entradas.length * 12, temProxima ? proximo : 0, true);
  return bloco;
}

/** Monta o TIFF inteiro na memória (para testes). O escritor usa `escreverTiff`, que não junta nada. */
export async function montarTiffComprimido(paginas: PaginaTiffComprimida[]): Promise<Uint8Array> {
  const partes: Uint8Array[] = [];
  await escreverTiff(paginas, async p => { partes.push(p.slice()); });
  let total = 0;
  for (const p of partes) total += p.length;
  const saida = new Uint8Array(total);
  let o = 0;
  for (const p of partes) { saida.set(p, o); o += p.length; }
  return saida;
}

/** Cria o escritor de TIFF multipágina. Como faz: desenha cada página, comprime o RGB com zlib e guarda as tiras prontas; só depois de todas as páginas abre o arquivo e escreve tudo em pedaços (escreverTiff). */
export function criarEscritorTiff(rasterizar: RasterizarPagina = rasterizarNoNavegador): Escritor {
  return {
    formato: 'tiff',
    aceita: ['fixo'],
    async escrever(doc: DocModel, opcoes: OpcoesSaida, ctx: Ctx, saida: Saida): Promise<void> {
      if (doc.conteudo.forma !== 'fixo') throw new ConvertError('INTERNO');
      const paginas = doc.conteudo.paginas;
      conferirPaginas(paginas.length, 'imagem');
      const dpi = opcoes.dpi ?? LIMITES.raster.dpiPadrao;
      ctx.paginas(paginas.length);
      const pronto: PaginaTiffComprimida[] = [];
      for (let i = 0; i < paginas.length; i++) {
        await cedo(ctx, i + 1);
        const tela = await rasterizar(paginas[i], doc.imagens, dpi);
        const rgb = await tela.rgb();
        pronto.push({ largura: tela.largura, altura: tela.altura, comprimido: zlibSync(rgb, { level: NIVEL_ZLIB }) });
        await passo(ctx, i + 1, paginas.length);
      }
      ctx.gravando?.();
      const arq = saida.arquivo(`${ctx.nomeBase}.tiff`, 'image/tiff');
      await escreverTiff(pronto, p => arq.escrever(p));
      await arq.fechar();
    },
  };
}

/** Escritor de TIFF com o desenho do navegador (o registro usa este). */
export const escritor: Escritor = criarEscritorTiff();
