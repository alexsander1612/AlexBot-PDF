/**
 * Fase C (C05, Nina): utilitários dos escritores de texto (TXT, MD, HTML, RTF, EPUB, ODT, CSV). Puro: roda no
 * worker e no node.
 *
 * - Nenhum escritor entrega bytes soltos: o texto passa por `Gravacao` (pedaços de ~64 KB) ou pelo EscritorZip.
 * - `bytes()` copia antes de entregar: o nativo transfere o buffer inteiro e o ImagemDoc precisa continuar válido.
 * - `papeis()` tira cabeçalho e rodapé do fluxo: para quem tem o conceito (ODT, RTF) eles vão para o destino;
 *   para os demais viram aviso CONTEUDO_NAO_SUPORTADO.
 */
import type { ArquivoSaida, Ctx, Trecho } from '../contrato.ts';
import type { Bloco, Celula, DocModel, ImagemDoc, Pagina, Paragrafo } from '../modelo.ts';
import { ConvertError } from '../erros.ts';
import { LIMITES } from '../limites.ts';
import { limparXml } from '../xml/escrever.ts';
import { textoDoBloco } from '../adaptar.ts';

/** Codificador UTF-8: transforma o texto em bytes antes de ir para o arquivo. */
const codificador = new TextEncoder();
/** Tamanho (em caracteres, aprox. bytes) do pedaço de texto antes de descarregar no arquivo: 64 KB. */
const PEDACO_TEXTO = 64 * 1024;
/** Quantos bytes de imagem entram por vez na conversão para base64 (evita estourar a pilha com String.fromCharCode). */
const TAMANHO_PEDACO_BASE64 = 0x8000;
/** Profundidade máxima de listas aninhadas: acima disso o item fica no nível do limite. */
const PROFUNDIDADE_MAX_LISTA = 64;
/** Maior valor de um canal de cor em bytes (0 a 255). */
const MAXIMO_CANAL_COR = 255;
/** A cada quantas unidades de trabalho o escritor cede o processador (cancelamento e tela). */
const UNIDADES_ENTRE_PAUSAS = 200;
/** A cada quantos blocos de topo o escritor informa o progresso. */
const BLOCOS_ENTRE_PROGRESSO = 50;

/** Tira o que o XML não aceita e troca CR/CRLF por LF. Use antes de qualquer saída de texto. */
export function normalizar(s: string | undefined | null): string {
  return limparXml(String(s ?? '')).replace(/\r\n?/g, '\n');
}

/** Texto corrido de um conjunto de trechos (sem formatação). */
export function textoDeTrechos(trechos: Trecho[]): string {
  return trechos.map(t => normalizar(t.texto)).join('');
}

/** Uma linha só: quebras viram espaço. */
export function emLinha(s: string): string {
  return normalizar(s).replace(/\s*\n\s*/g, ' ').trim();
}

/** Texto puro de uma célula de tabela, numa linha. */
export function textoCelula(c: Celula): string {
  return emLinha(c.blocos.map(b => textoDoBloco(b)).filter(Boolean).join(' '));
}

/** Destino de texto em pedaços (fluxo). */
export interface Destino { s(texto: string): Promise<void> }

/** Grava em pedaços de ~64 KB; cada pedaço inteiro vai para o ArquivoSaida. BOM opcional (UTF-8 com BOM). */
export class Gravacao implements Destino {
  private arq: ArquivoSaida;
  private ctx: Ctx;
  private partes: string[] = [];
  private tam = 0;

  constructor(arq: ArquivoSaida, ctx: Ctx, bom = false) {
    this.arq = arq;
    this.ctx = ctx;
    if (bom) this.partes.push('﻿');
  }

  async s(texto: string): Promise<void> {
    if (!texto) return;
    this.partes.push(texto);
    this.tam += texto.length;
    if (this.tam >= PEDACO_TEXTO) await this.drenar();
  }

  /** Bytes prontos (imagens). Copiados: o buffer original pode ser transferido e o modelo precisa dele. */
  async bytes(b: Uint8Array): Promise<void> {
    await this.drenar();
    if (b.length) await this.arq.escrever(b.slice(0));
  }

  async fechar(): Promise<void> {
    await this.drenar();
    await this.arq.fechar();
  }

  private async drenar(): Promise<void> {
    if (this.partes.length === 0) return;
    const b = codificador.encode(this.partes.join(''));
    this.partes = [];
    this.tam = 0;
    this.ctx.conferir();
    await this.arq.escrever(b);
  }
}

/** Destino que junta tudo em memória (para partes pequenas que vão para dentro de um ZIP). */
export class Acumulador implements Destino {
  private partes: string[] = [];

  async s(texto: string): Promise<void> { this.partes.push(texto); }

  texto(): string { return this.partes.join(''); }
}

/** Base64 de bytes (sem pilha estourada em imagens grandes). */
export function base64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += TAMANHO_PEDACO_BASE64) s += String.fromCharCode(...Array.from(b.subarray(i, i + TAMANHO_PEDACO_BASE64)));
  return btoa(s);
}

/** Extensão de arquivo para a imagem guardada no modelo (só JPEG ou PNG). */
export function extensaoImagem(img: ImagemDoc): 'png' | 'jpg' {
  return img.mime === 'image/png' ? 'png' : 'jpg';
}

/** Modelo de fluxo ou INTERNO (o orquestrador adapta antes de chamar o escritor). */
export function fluxoDe(doc: DocModel): { pagina: Pagina; blocos: Bloco[] } {
  if (doc.conteudo.forma !== 'fluxo') throw new ConvertError('INTERNO');
  return { pagina: doc.conteudo.pagina, blocos: doc.conteudo.blocos };
}

/** Título do documento: o do metadado ou o nome do arquivo de entrada. */
export function tituloDoc(doc: DocModel, ctx: Ctx): string {
  return emLinha(doc.meta.titulo ?? '') || ctx.nomeBase;
}

/** Textos de cabeçalho e rodapé, sem repetição, na ordem em que aparecem. */
export interface Papeis { cabecalho: string[]; rodape: string[] }

/** Estado de `papeis()` numa passagem: cabeçalhos já emitidos no corpo (cada um sai uma vez só). */
export interface EstadoPapeis { emitidos: Set<string> }

/** Chave de cabeçalho: o texto com os números trocados por `#` (o número da página não muda o cabeçalho). */
function chaveDeCabecalho(b: Paragrafo): string {
  return emLinha(textoDeTrechos(b.trechos)).replace(/\d+/g, '#');
}

/**
 * Tira de `blocos` os parágrafos de cabeçalho e rodapé (inclusive dentro de listas e tabelas).
 * Com `destino`, guarda os textos nele (ODT e RTF têm o conceito). Sem `destino` (TXT, MD, HTML, EPUB):
 *  - o cabeçalho sai UMA vez, no corpo, em todos os formatos (decisão da equipe, 11/12/2026, repassada pelo
 *    coordenador: o cabeçalho que aparece em todas as páginas e o que aparece uma só vez seguem a mesma regra);
 *    se o mesmo cabeçalho se repetir no fluxo, só a primeira ocorrência entra;
 *  - rodapé segue como antes: fora do corpo, com aviso CONTEUDO_NAO_SUPORTADO.
 */
export function papeis(blocos: Bloco[], ctx: Ctx | null, destino?: Papeis, estado?: EstadoPapeis): Bloco[] {
  const est: EstadoPapeis = estado ?? { emitidos: new Set<string>() };
  const saida: Bloco[] = [];
  for (const b of blocos) {
    if (b.tipo === 'p' && (b.papel === 'cabecalho' || b.papel === 'rodape')) {
      if (destino) {
        const t = emLinha(textoDeTrechos(b.trechos));
        const lista = b.papel === 'cabecalho' ? destino.cabecalho : destino.rodape;
        if (t && !lista.includes(t)) lista.push(t);
      } else if (b.papel === 'cabecalho') {
        const k = chaveDeCabecalho(b);
        if (!est.emitidos.has(k)) {
          est.emitidos.add(k);
          const copia: Paragrafo = { ...b, trechos: b.trechos };
          delete copia.papel;
          saida.push(copia);
        }
      } else {
        ctx?.aviso('CONTEUDO_NAO_SUPORTADO');
      }
      continue;
    }
    if (b.tipo === 'lista') {
      saida.push({ ...b, itens: b.itens.map(it => ({ nivel: it.nivel, blocos: papeis(it.blocos, ctx, destino, est) })) });
    } else if (b.tipo === 'tabela') {
      saida.push({ ...b, linhas: b.linhas.map(l => l.map(c => ({ ...c, blocos: papeis(c.blocos, ctx, destino, est) }))) });
    } else {
      saida.push(b);
    }
  }
  return saida;
}

/** Nó de lista aninhada: um item e os itens filhos (um nível abaixo). */
export interface NoItem { blocos: Bloco[]; filhos: NoItem[] }

interface Quadro { nivel: number; lista: NoItem[] }

/**
 * Transforma a lista plana (`nivel` de cada item) numa árvore. Um item mais fundo vira filho do item anterior.
 * Profundidade limitada a 64 (acima disso o item fica no mesmo nível do limite).
 */
export function arvoreDeItens(itens: { nivel: number; blocos: Bloco[] }[]): NoItem[] {
  const raiz: NoItem[] = [];
  if (itens.length === 0) return raiz;
  const base = itens.reduce((m, i) => Math.min(m, i.nivel), Infinity);
  const pilha: Quadro[] = [{ nivel: 0, lista: raiz }];
  for (const it of itens) {
    const n = Math.min(Math.max(0, it.nivel - base), PROFUNDIDADE_MAX_LISTA);
    while (pilha.length > 1 && pilha[pilha.length - 1].nivel > n) pilha.pop();
    let topo = pilha[pilha.length - 1];
    if (topo.nivel < n) {
      const ultimo = topo.lista[topo.lista.length - 1];
      if (ultimo) {
        topo = { nivel: n, lista: ultimo.filhos };
        pilha.push(topo);
      }
    }
    topo.lista.push({ blocos: it.blocos, filhos: [] });
  }
  return raiz;
}

/** Imagens citadas pelos blocos (recursivo), sem repetir, na ordem da primeira aparição. */
export function imagensUsadas(blocos: Bloco[], doc: DocModel): ImagemDoc[] {
  const vistos = new Set<string>();
  const saida: ImagemDoc[] = [];
  const andar = (lista: Bloco[], prof: number): void => {
    if (prof > LIMITES.profundidade) throw new ConvertError('INVALIDO');
    for (const b of lista) {
      if (b.tipo === 'imagem') {
        if (vistos.has(b.imagem)) continue;
        const img = doc.imagens.get(b.imagem);
        if (img) { vistos.add(b.imagem); saida.push(img); }
      } else if (b.tipo === 'lista') {
        for (const it of b.itens) andar(it.blocos, prof + 1);
      } else if (b.tipo === 'tabela') {
        for (const l of b.linhas) for (const c of l) andar(c.blocos, prof + 1);
      }
    }
  };
  andar(blocos, 0);
  return saida;
}

/** Pausa para o cancelamento chegar e para o laço de eventos respirar (a cada ~200 unidades). */
export async function cedo(ctx: Ctx, n: number): Promise<void> {
  ctx.conferir();
  if (n % UNIDADES_ENTRE_PAUSAS === 0) await ctx.ceder();
}

/** Avanço do escritor sobre os blocos de topo. */
export async function passo(ctx: Ctx, feito: number, total: number): Promise<void> {
  ctx.conferir();
  if (feito % BLOCOS_ENTRE_PROGRESSO === 0) {
    ctx.progresso(feito, total);
    await ctx.ceder();
  }
}

/** Cor 0..1 para #rrggbb. */
export function hexCor(c: [number, number, number]): string {
  const p = (v: number) => Math.round(Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0)) * MAXIMO_CANAL_COR).toString(16).padStart(2, '0');
  return `#${p(c[0])}${p(c[1])}${p(c[2])}`;
}

