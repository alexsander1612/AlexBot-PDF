/**
 * Fase C (C01, Bento): o `Ctx` que os leitores e escritores recebem (worker). Puro: roda no worker e no node.
 *
 * `imagem()` confere os tetos pelo CABEÇALHO antes de guardar, tira os metadados de JPEG e PNG (EXIF, XMP, texto,
 * hora) e deduplica pelo hash do conteúdo. JPEG e PNG passam direto; outros formatos precisam de um decodificador,
 * que entra pela opção `decodificar` (C10). Sem ele, dizem NAO_SUPORTADO.
 * Pendência: redução de imagem acima de 40 MP (precisa de decodificar) — hoje vira GRANDE_DEMAIS.
 */
import type { Ctx, IdImagem, ImagemDoc, Aviso, CodigoAviso } from './contrato.ts';
import type { Limites } from './limites.ts';
import { ConvertError } from './erros.ts';
import { FRASES_LIMITE, LIMITES, decisaoImagem } from './limites.ts';

export interface Cabecalho { mime: 'image/jpeg' | 'image/png'; largura: number; altura: number }

const invalido = (): never => { throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura); };
const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];

/** Dimensões e tipo lidos do cabeçalho de um JPEG ou PNG. `null` se não for um dos dois. */
export function cabecalhoImagem(b: Uint8Array): Cabecalho | null {
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[12] === 0x49 && b[13] === 0x48 && b[14] === 0x44 && b[15] === 0x52) {
    return { mime: 'image/png', largura: u32(b, 16), altura: u32(b, 20) };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 4 <= b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        if (i + 9 > b.length) return null;
        return { mime: 'image/jpeg', altura: u16(b, i + 5), largura: u16(b, i + 7) };
      }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      if (m === 0xda) return null;                       // começo dos dados sem SOF antes
      i += 2 + u16(b, i + 2);
    }
  }
  return null;
}

/**
 * Copia a imagem sem os metadados: PNG sem tEXt, zTXt, iTXt, eXIf, tIME; JPEG sem APPn (exceto APP0 JFIF,
 * APP2 perfil de cor e APP14 Adobe) e sem COM. Estrutura quebrada → INVALIDO.
 */
export function limparMetadados(b: Uint8Array, mime: Cabecalho['mime']): Uint8Array {
  const partes: Uint8Array[] = [];
  if (mime === 'image/png') {
    const fora = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);
    partes.push(b.subarray(0, 8));
    let i = 8;
    while (i + 12 <= b.length) {
      const len = u32(b, i);
      if (i + 12 + len > b.length) invalido();
      const tipo = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
      if (!fora.has(tipo)) partes.push(b.subarray(i, i + 12 + len));
      i += 12 + len;
      if (tipo === 'IEND') break;
    }
  } else {
    partes.push(b.subarray(0, 2));
    let i = 2;
    while (i < b.length) {
      if (b[i] !== 0xff) invalido();
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m === 0xda) { partes.push(b.subarray(i)); break; }          // dados da imagem até o fim
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { partes.push(b.subarray(i, i + 2)); i += 2; continue; }
      if (i + 4 > b.length) invalido();
      const len = u16(b, i + 2);
      if (i + 2 + len > b.length) invalido();
      const quer = (m >= 0xe0 && m <= 0xef) ? (m === 0xe0 || m === 0xe2 || m === 0xee) : m !== 0xfe;
      if (quer) partes.push(b.subarray(i, i + 2 + len));
      i += 2 + len;
    }
  }
  let total = 0;
  for (const p of partes) total += p.length;
  const saida = new Uint8Array(total);
  let o = 0;
  for (const p of partes) { saida.set(p, o); o += p.length; }
  return saida;
}

async function hashHex(b: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', b));
  let s = '';
  for (let i = 0; i < d.length; i++) s += d[i].toString(16).padStart(2, '0');
  return s;
}

/** Decodificador opcional (C10): devolve JPEG ou PNG já reduzido, se preciso. */
export type Decodificar = (bytes: Uint8Array, dica?: string) => Promise<{ bytes: Uint8Array; mime: Cabecalho['mime']; largura: number; altura: number }>;

export interface OpcoesCtx {
  nomeBase: string;
  limites?: Limites;
  conferir(): void;
  ceder(): Promise<void>;
  progresso(feito: number, total: number): void;
  imagens: Map<IdImagem, ImagemDoc>;
  lerFonte(arquivo: string): Promise<Uint8Array>;
  decodificar?: Decodificar;
  /** Etapa 'Gravando' (C07): o núcleo passa a etapa 3 ao receber o aviso do escritor. */
  gravando?(): void;
}

/** Ctx do worker, com o que o núcleo precisa ler no fim (avisos e páginas). */
export interface CtxDoWorker extends Ctx {
  avisosDoTrabalho(): Aviso[];
  paginasDoTrabalho(): number;
}

const NOME_FONTE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;

export function criarCtx(o: OpcoesCtx): CtxDoWorker {
  const limites = o.limites ?? LIMITES;
  const avisos = new Map<CodigoAviso, number>();
  let paginas = 0;
  let imagensNovas = 0;
  let somaImagens = 0;

  const ctx: CtxDoWorker = {
    limites,
    nomeBase: o.nomeBase,
    conferir: o.conferir,
    ceder: () => o.ceder(),
    progresso: (feito, total) => o.progresso(feito, total),
    aviso(codigo: CodigoAviso) { avisos.set(codigo, (avisos.get(codigo) ?? 0) + 1); },
    paginas(n: number) { paginas = Math.max(0, Math.floor(n) || 0); },
    gravando() { o.gravando?.(); },
    async imagem(bytes: Uint8Array, dica?: string): Promise<ImagemDoc> {
      o.conferir();
      if (bytes.length > limites.imagem.bytes) throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.imagemGrande);
      let arq: Uint8Array = bytes;
      let cab = cabecalhoImagem(bytes);
      if (!cab) {
        if (!o.decodificar) throw new ConvertError('NAO_SUPORTADO', 'Este tipo de imagem ainda não pode ser convertido.');
        const d = await o.decodificar(bytes, dica);
        arq = d.bytes; cab = { mime: d.mime, largura: d.largura, altura: d.altura };
      }
      if (decisaoImagem(cab.largura, cab.altura) !== 'ok') throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.imagemGrande);
      if (imagensNovas >= limites.imagem.porTrabalho) throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.imagensDemais);
      const limpa = limparMetadados(arq, cab.mime);
      const id = await hashHex(limpa);
      const existente = o.imagens.get(id);
      if (existente) return existente;
      if (somaImagens + limpa.length > limites.imagem.somaNoModelo) throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.imagemGrande);
      somaImagens += limpa.length;
      imagensNovas++;
      const doc: ImagemDoc = { id, mime: cab.mime, bytes: limpa, largura: cab.largura, altura: cab.altura };
      o.imagens.set(id, doc);
      return doc;
    },
    async fonte(arquivo: string): Promise<Uint8Array> {
      o.conferir();
      if (!NOME_FONTE.test(arquivo) || arquivo.includes('..')) throw new ConvertError('INTERNO');
      return o.lerFonte(arquivo);
    },
    avisosDoTrabalho: () => [...avisos].map(([codigo, quantidade]) => ({ codigo, quantidade })),
    paginasDoTrabalho: () => paginas,
  };
  return ctx;
}
