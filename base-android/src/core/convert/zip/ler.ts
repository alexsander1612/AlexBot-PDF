/**
 * Fase C (C01, Bento): leitura de ZIP com a guarda (guarda.ts) e expansão CONTADA. Puro: roda no worker e no node.
 *
 * - O diretório central é conferido antes de qualquer expansão (`abrirZip` → `lerDiretorio`).
 * - Cada entrada é expandida em fluxo (fflate `Inflate`) e os bytes REAIS são contados: o tamanho declarado não
 *   é confiável. Passar do declarado ou do teto → EXPANDE_DEMAIS; entrada curta ou CRC errado → INVALIDO.
 * - `conferir` (opcional) é chamado a cada fatia de 16 KB: é o que deixa o cancelamento chegar a uma entrada grande.
 */
import { Inflate } from 'fflate';
import { ConvertError, ehConvertError } from '../erros.ts';
import { FRASES_LIMITE, LIMITES } from '../limites.ts';
import { crc32, lerDiretorio, nomeSeguro } from './guarda.ts';
import type { EntradaZip, LimitesZip } from './guarda.ts';

export type { EntradaZip, LimitesZip };

const FATIA = 16 * 1024;
function invalido(): never { throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura); }
function bomba(): never { throw new ConvertError('EXPANDE_DEMAIS', FRASES_LIMITE.expande); }

export interface ArquivoZip {
  /** Entradas na ordem do diretório (pastas incluídas). */
  readonly entradas: readonly EntradaZip[];
  /** Existe uma entrada com este nome (normalizado, sensível a maiúsculas). */
  tem(nome: string): boolean;
  /** Expande uma entrada de arquivo. `maximo`: teto do tamanho (padrão: LIMITES.zip.parteXml). */
  ler(nome: string, o?: { maximo?: number; conferir?: () => void }): Uint8Array;
  /** Bytes reais já expandidos por este leitor (para o teto total). */
  readonly expandidoLido: number;
}

/** Abre um ZIP: confere o diretório inteiro e devolve o leitor. Não expande nada ainda. */
export function abrirZip(bytes: Uint8Array, lim: LimitesZip = LIMITES.zip): ArquivoZip {
  const entradas = lerDiretorio(bytes, lim);
  const porNome = new Map<string, EntradaZip>();
  for (const e of entradas) porNome.set(e.nome, e);
  let lido = 0;
  return {
    entradas,
    tem: nome => porNome.has(nomeSeguro(nome)),
    get expandidoLido() { return lido; },
    ler(nome, o) {
      const e = porNome.get(nomeSeguro(nome));
      if (!e || e.pasta) invalido();
      const teto = Math.min(o?.maximo ?? LIMITES.zip.parteXml, lim.expandido);
      if (e.tamanho > teto) bomba();
      const out = expandir(bytes, e, o?.conferir);
      lido += out.length;
      if (lido > lim.expandido) bomba();
      return out;
    },
  };
}

function expandir(b: Uint8Array, e: EntradaZip, conferir?: () => void): Uint8Array {
  const dados = b.subarray(e.dados, e.dados + e.comprimido);
  let out: Uint8Array;
  try {
    if (e.metodo === 0) {
      out = dados.slice(0);
    } else if (e.tamanho === 0) {
      out = new Uint8Array(0);
    } else {
      out = new Uint8Array(e.tamanho);
      let pos = 0;
      const inf = new Inflate(pedaco => {
        if (pos + pedaco.length > e.tamanho) bomba();      // mais do que foi declarado: o declarado mentiu
        out.set(pedaco, pos);
        pos += pedaco.length;
      });
      for (let off = 0; off < dados.length; off += FATIA) {
        conferir?.();
        const fim = off + FATIA >= dados.length;
        inf.push(dados.subarray(off, Math.min(off + FATIA, dados.length)), fim);
      }
      if (pos !== e.tamanho) invalido();                   // terminou antes do declarado
    }
  } catch (err) {
    if (ehConvertError(err)) throw err;
    if (err instanceof RangeError) throw new ConvertError('SEM_MEMORIA');
    throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura);   // erro de descompressão: nunca a mensagem da biblioteca
  }
  if (out.length !== e.tamanho) invalido();
  if (crc32(out) !== e.crc) invalido();
  return out;
}

/**
 * Caminho de uma parte referenciada por outra (ex.: `../media/a.png` a partir de `word/document.xml`).
 * Normaliza dentro do pacote; subir acima da raiz é INVALIDO; esquema (`http:`, `file:`) é INVALIDO.
 * Caminho começando com `/` é a partir da raiz do pacote.
 */
export function resolverNoPacote(base: string, alvo: string): string {
  if (typeof alvo !== 'string' || alvo.length === 0 || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(alvo)) invalido();
  let caminho = alvo.split(/[?#]/)[0].replace(/\\/g, '/');
  try { caminho = decodeURIComponent(caminho); } catch { invalido(); }
  const pilha = caminho.startsWith('/') ? [] : String(base).split('/').slice(0, -1).filter(Boolean);
  for (const p of caminho.split('/')) {
    if (p === '' || p === '.') continue;
    if (p === '..') { if (pilha.length === 0) invalido(); pilha.pop(); continue; }
    pilha.push(p);
  }
  if (pilha.length === 0) invalido();
  return nomeSeguro(pilha.join('/'));
}
