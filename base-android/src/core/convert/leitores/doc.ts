/**
 * Fase C (C06, Flora): leitor de DOC (Word 97 a 2003, binário) → DocModel de forma 'fluxo'. MELHOR ESFORÇO.
 *
 * Duas partes, ambas próprias (sem SheetJS):
 *  - `abrirCfb`: contêiner OLE/CFB mínimo, só leitura. Confere assinatura, tamanho de setor (512 ou 4096), cadeias da
 *    FAT e da mini FAT (com teto de voltas: nada de laço), limites de cada setor e tamanho declarado de cada fluxo.
 *  - `leitor`: fluxo WordDocument → FIB (cabeçalho) → tabela de peças (CLX / PlcPcd) → texto. Cada peça é conferida
 *    contra o tamanho do fluxo; peça ANSI (cp1252) ou UTF-16LE. Parágrafos vêm do \r; campos (\x13 \x14 \x15) entram
 *    pelo resultado; \x07 vira tabulação; figuras e objetos viram aviso.
 *
 * O que NÃO é lido (por isso "melhor esforço"): negrito, itálico, tamanho e alinhamento (vêm das tabelas de formatação
 * FKP), estilos, listas, tabelas de verdade (ficam como texto separado por tabulação), imagens, cabeçalho e rodapé,
 * tamanho da página (usa-se A4). Arquivo com senha (bit fEncrypted da FIB) é recusado como PROTEGIDO.
 * Não foi validado com arquivos .doc reais neste ambiente: só com contêineres montados nos testes.
 */
import type { Bloco, Ctx, DocModel, Leitor, Paragrafo, Trecho } from '../contrato.ts';
import { ConvertError } from '../erros.ts';
import { FRASES_LIMITE, LIMITES } from '../limites.ts';
import { PAGINA_A4, docVazio } from '../modelo.ts';
import { cp1252 } from './comum-word.ts';

/** Lança INVALIDO com a frase de estrutura. Tipo `never`: serve dentro de expressões. */
function invalido(): never { throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura); }
/** Assinatura do contêiner OLE (CFB), que o .doc compartilha com o .xls antigo e com arquivos cifrados. */
const ASSINATURA = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
/** Valor de setor livre (FREESECT) na tabela FAT. */
const LIVRE = 0xffffffff;
/** Marca de fim de cadeia de setores (ENDOFCHAIN) na tabela FAT. */
const FIM = 0xfffffffe;
/** Número máximo de passos ao seguir uma cadeia de setores. Impede laço infinito num arquivo hostil. */
const TETO_VOLTAS = 100000;

/** Contêiner CFB já aberto: devolve os bytes de um fluxo pelo nome (ou undefined) e diz se o fluxo existe. comum-slide.ts usa a mesma abertura para detectar arquivo cifrado. */
export interface Cfb { fluxo(nome: string): Uint8Array | undefined; existe(nome: string): boolean }

/** Lê um inteiro de 32 bits little-endian na posição o. Fora dos limites do buffer lança INVALIDO. */
function u32(b: Uint8Array, o: number): number {
  if (o < 0 || o + 4 > b.length) invalido();
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}
/** Lê um inteiro de 16 bits little-endian na posição o. Fora dos limites do buffer lança INVALIDO. */
function u16(b: Uint8Array, o: number): number {
  if (o < 0 || o + 2 > b.length) invalido();
  return b[o] | (b[o + 1] << 8);
}

/** Junta partes; com `tamanho`, corta (e recusa se faltar dado). */
function juntar(partes: Uint8Array[], tamanho?: number): Uint8Array {
  let total = 0;
  for (const p of partes) total += p.length;
  if (tamanho !== undefined) { if (tamanho > total) invalido(); total = tamanho; }
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of partes) {
    if (o >= total) break;
    const c = Math.min(p.length, total - o);
    out.set(p.subarray(0, c), o);
    o += c;
  }
  return out;
}

/** Abre um contêiner CFB (OLE2) já na memória. Só leitura. */
export function abrirCfb(b: Uint8Array): Cfb {
  if (b.length < 512 || !ASSINATURA.every((v, i) => b[i] === v)) invalido();
  const shift = u16(b, 0x1e);
  if (shift !== 9 && shift !== 12) invalido();
  if (u16(b, 0x20) !== 6) invalido();
  const tam = 1 << shift;
  const nFat = u32(b, 0x2c), dirIni = u32(b, 0x30), corte = u32(b, 0x38);
  const miniFatIni = u32(b, 0x3c), nMiniFat = u32(b, 0x40), difatIni = u32(b, 0x44);
  // os setores da FAT precisam existir no arquivo: teto pelo tamanho real (não pelo número declarado)
  if (nFat === 0 || nFat > Math.floor(b.length / tam) || nFat > TETO_VOLTAS) invalido();

  const setor = (s: number): Uint8Array => {
    const off = (s + 1) * tam;
    if (s >= LIVRE - 10 || off >= b.length) invalido();
    return b.subarray(off, Math.min(off + tam, b.length));
  };

  // Lista dos setores da FAT: 109 no cabeçalho e o resto pela cadeia DIFAT.
  const setoresFat: number[] = [];
  for (let k = 0; k < 109 && setoresFat.length < nFat; k++) {
    const s = u32(b, 0x4c + 4 * k);
    if (s !== LIVRE) setoresFat.push(s);
  }
  let difat = difatIni;
  for (let voltas = 0; setoresFat.length < nFat && difat !== FIM && difat !== LIVRE; voltas++) {
    if (voltas > TETO_VOLTAS) invalido();
    const s = setor(difat);
    for (let k = 0; k < tam / 4 - 1 && setoresFat.length < nFat; k++) {
      const x = u32(s, 4 * k);
      if (x !== LIVRE) setoresFat.push(x);
    }
    difat = u32(s, tam - 4);
  }
  if (setoresFat.length < nFat) invalido();

  const porSetor = tam / 4;
  const fat = new Uint32Array(setoresFat.length * porSetor);
  setoresFat.forEach((fs, f) => {
    const s = setor(fs);
    for (let k = 0; k < porSetor; k++) fat[f * porSetor + k] = u32(s, 4 * k);
  });

  const cadeiaDe = (ini: number, tabela: Uint32Array): number[] => {
    const lista: number[] = [];
    let s = ini;
    while (s !== FIM) {
      if (s >= tabela.length) invalido();          // livre ou valor especial onde deveria haver setor
      if (lista.length > tabela.length) invalido(); // laço
      lista.push(s);
      s = tabela[s];
    }
    return lista;
  };

  const dir = juntar(cadeiaDe(dirIni, fat).map(setor));
  interface Entrada { nome: string; tipo: number; ini: number; tam: number }
  const entradas: Entrada[] = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const lenNome = u16(dir, o + 64);
    let nome = '';
    if (lenNome >= 2 && lenNome <= 64) for (let k = 0; k < lenNome - 2; k += 2) nome += String.fromCharCode(u16(dir, o + k));
    const baixo = u32(dir, o + 120), alto = shift === 9 ? 0 : u32(dir, o + 124);
    entradas.push({ nome, tipo: dir[o + 66], ini: u32(dir, o + 116), tam: alto * 4294967296 + baixo });
  }

  // Mini fluxo (a raiz guarda os dados de fluxos pequenos) e mini FAT.
  const raiz = entradas.length && entradas[0].tipo === 5 ? entradas[0] : undefined;
  const miniFluxo = raiz && raiz.ini !== FIM && raiz.tam > 0 ? juntar(cadeiaDe(raiz.ini, fat).map(setor), raiz.tam) : new Uint8Array(0);
  let miniFat = new Uint32Array(0);
  if (nMiniFat > 0 && miniFatIni !== FIM) {
    const bytes = juntar(cadeiaDe(miniFatIni, fat).map(setor));
    miniFat = new Uint32Array(Math.floor(bytes.length / 4));
    for (let k = 0; k < miniFat.length; k++) miniFat[k] = u32(bytes, 4 * k);
  }

  const achar = (nome: string) => {
    const alvo = nome.toLowerCase();
    return entradas.find(x => x.tipo === 2 && x.nome.toLowerCase() === alvo);
  };
  return {
    existe(nome: string): boolean { return achar(nome) !== undefined; },
    fluxo(nome: string): Uint8Array | undefined {
      const e = achar(nome);
      if (!e) return undefined;
      if (e.tam > LIMITES.binarioAntigo.bytes) invalido();
      if (e.tam === 0) return new Uint8Array(0);
      if (e.tam < corte) {
        const partes: Uint8Array[] = [];
        for (const s of cadeiaDe(e.ini, miniFat)) {
          const off = s * 64;
          if (off >= miniFluxo.length) invalido();
          partes.push(miniFluxo.subarray(off, Math.min(off + 64, miniFluxo.length)));
        }
        return juntar(partes, e.tam);
      }
      return juntar(cadeiaDe(e.ini, fat).map(setor), e.tam);
    },
  };
}

/** Peça de texto: intervalo de caracteres (cp0 a cp1), deslocamento no fluxo WordDocument e se é ANSI (um byte por caractere) ou UTF-16 (dois bytes). Na peça ANSI o deslocamento vem em dobro e é dividido por 2 ao ser lido. */
interface Peca { cp0: number; cp1: number; deslocamento: number; ansi: boolean }

/** CLX: pula os Prc e lê o PlcPcd (CPs e peças). */
function lerPecas(clx: Uint8Array): Peca[] {
  let o = 0;
  while (o < clx.length && clx[o] === 0x01) {
    o += 3 + u16(clx, o + 1);
    if (o > clx.length) invalido();
  }
  if (o >= clx.length || clx[o] !== 0x02) invalido();
  const lcb = u32(clx, o + 1);
  o += 5;
  if (lcb < 16 || (lcb - 4) % 12 !== 0 || o + lcb > clx.length) invalido();
  const n = (lcb - 4) / 12;
  if (n > 1000000) invalido();
  const cps: number[] = [];
  for (let i = 0; i <= n; i++) cps.push(u32(clx, o + 4 * i));
  const pecas: Peca[] = [];
  for (let i = 0; i < n; i++) {
    if (cps[i + 1] < cps[i]) invalido();
    const fc = u32(clx, o + 4 * (n + 1) + 8 * i + 2);
    const ansi = (fc & 0x40000000) !== 0;
    const bruto = fc & 0x3fffffff;
    pecas.push({ cp0: cps[i], cp1: cps[i + 1], deslocamento: ansi ? bruto / 2 : bruto, ansi });
  }
  return pecas;
}

/** Texto cru do documento (sem a interpretação dos caracteres de controle). */
async function textoDasPecas(wd: Uint8Array, pecas: Peca[], ctx: Ctx): Promise<string> {
  // cada caractere ocupa pelo menos 1 byte do fluxo: a soma das peças não pode passar do fluxo (nem com sobreposição)
  let total = 0;
  for (const p of pecas) total += p.cp1 - p.cp0;
  if (total > wd.length) invalido();
  let s = '';
  for (let k = 0; k < pecas.length; k++) {
    if (k % 64 === 0) { ctx.conferir(); await ctx.ceder(); }
    const p = pecas[k];
    const qtd = p.cp1 - p.cp0;
    if (qtd > LIMITES.texto.bytes) throw new ConvertError('GRANDE_DEMAIS', FRASES_LIMITE.arquivoGrande(LIMITES.texto.bytes));
    if (p.ansi) {
      if (p.deslocamento + qtd > wd.length) invalido();
      for (let i = 0; i < qtd; i++) s += cp1252(wd[p.deslocamento + i]);
    } else {
      if (p.deslocamento + 2 * qtd > wd.length) invalido();
      for (let i = 0; i < qtd; i++) {
        const o = p.deslocamento + 2 * i;
        s += String.fromCharCode(wd[o] | (wd[o + 1] << 8));
      }
    }
  }
  return s;
}

/** Caracteres de controle → parágrafos e trechos. Campos: o código (antes do \x14) não aparece. */
async function paragrafos(texto: string, ctx: Ctx): Promise<{ blocos: Bloco[]; figuras: number }> {
  const blocos: Bloco[] = [];
  const campos: number[] = [];         // 1 = dentro do código do campo
  let trechos: Trecho[] = [];
  let buf = '';
  let figuras = 0;
  const flush = () => { if (buf) { trechos.push({ texto: buf }); buf = ''; } };
  const fimPar = () => {
    flush();
    while (trechos.length && trechos[trechos.length - 1].texto === '\t') trechos.pop();   // fim de linha de tabela
    const p: Paragrafo = { tipo: 'p', trechos };
    blocos.push(p);
    trechos = [];
  };
  const visivel = () => campos.length === 0 || campos[campos.length - 1] === 0;
  for (let i = 0; i < texto.length; i++) {
    if (i % 4096 === 0) { ctx.conferir(); await ctx.ceder(); }
    const c = texto.charCodeAt(i);
    switch (c) {
      case 0x0d: fimPar(); break;
      case 0x07: if (visivel()) buf += '\t'; break;
      case 0x0b: if (visivel()) buf += '\n'; break;
      case 0x0c: fimPar(); blocos.push({ tipo: 'quebra-pagina' }); break;
      case 0x01: case 0x08: figuras++; break;
      case 0x13:
        if (campos.length >= LIMITES.profundidade) invalido();
        flush(); campos.push(1); break;
      case 0x14: if (campos.length) campos[campos.length - 1] = 0; break;
      case 0x15: flush(); campos.pop(); break;
      case 0x09: if (visivel()) buf += '\t'; break;
      case 0x1e: if (visivel()) buf += '-'; break;
      case 0x1f: break;
      default:
        if (c < 0x20) break;
        if (visivel()) buf += texto[i];
    }
  }
  flush();
  if (trechos.length) fimPar();
  while (blocos.length) {
    const ult = blocos[blocos.length - 1];
    if (ult.tipo === 'p' && ult.trechos.length === 0) blocos.pop(); else break;
  }
  return { blocos, figuras };
}

/** Leitor de DOC (Word 97 a 2003). Como faz: reconhece pela assinatura e pela extensão, abre o contêiner, lê o fluxo WordDocument (com tamanho mínimo do cabeçalho), monta o texto pelas peças e converte em parágrafos. Figuras e campos viram aviso ou são ignorados, como descrito no cabeçalho do arquivo. */
export const leitor: Leitor = {
  formato: 'doc',
  reconhece(inicio, nome) {
    return inicio.length >= 8 && ASSINATURA.every((v, i) => inicio[i] === v) && /\.doc$/i.test(nome);
  },
  async ler(bytes, _opcoes, ctx) {
    const cfb = abrirCfb(bytes);
    const wd = cfb.fluxo('WordDocument');
    if (!wd || wd.length < 0x1aa) invalido();
    if (u16(wd, 0) !== 0xa5ec) invalido();          // wIdent da FIB
    const flags = u16(wd, 0x0a);
    if (flags & 0x0100) throw new ConvertError('PROTEGIDO');
    const tabela = cfb.fluxo((flags & 0x0200) ? '1Table' : '0Table');
    if (!tabela) invalido();
    const fcClx = u32(wd, 0x1a2), lcbClx = u32(wd, 0x1a6);
    if (lcbClx === 0 || fcClx + lcbClx > tabela.length) invalido();
    const pecas = lerPecas(tabela.subarray(fcClx, fcClx + lcbClx));
    const texto = await textoDasPecas(wd, pecas, ctx);
    const { blocos, figuras } = await paragrafos(texto, ctx);
    if (figuras > 0) ctx.aviso('CONTEUDO_NAO_SUPORTADO');
    const doc: DocModel = docVazio('fluxo', PAGINA_A4);
    doc.conteudo = { forma: 'fluxo', pagina: PAGINA_A4, blocos };
    return doc;
  },
};
