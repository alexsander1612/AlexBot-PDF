/**
 * Fase C (C07, Bento): quebra de linha pela largura REAL dos glifos (WORKER). Puro: só usa a função `medir` injetada.
 *
 * Um parágrafo vira linhas: palavras por espaço; uma palavra maior que a linha é cortada por caractere; `\n` força
 * quebra. Espaços no fim da linha não contam (e não são desenhados). A última linha do parágrafo fica marcada
 * (a justificação não a estica). Altura da linha = 1,2 × o maior tamanho; a linha de base fica a 0,95 × o maior tamanho
 * (o pedaço sobrescrito sobe `elevacao` a partir dela).
 */
import type { PDFFont } from '@cantoo/pdf-lib';
import type { RGB } from '../modelo.ts';

/** Um pedaço de texto com um estilo só (uma fonte, um tamanho, uma cor). */
export interface Trozo {
  texto: string;
  font: PDFFont;
  tamanho: number;
  cor?: RGB;
  link?: string;
  sublinhado?: boolean;
  riscado?: boolean;
  /** Deslocamento vertical da linha de base, em pontos (positivo = sobe, para sobrescrito). */
  elevacao: number;
}
/** Pedaço dentro de uma linha: `largura` já inclui a justificação (espaços esticados). */
export interface Pedaco extends Trozo { largura: number; espaco: boolean }
export interface Linha { pedacos: Pedaco[]; largura: number; altura: number; asc: number; ultima: boolean }
export type Medir = (font: PDFFont, tamanho: number, texto: string) => number;

/** Fator da altura de linha e da linha de base, em relação ao maior tamanho da linha. */
export const FATOR_LINHA = 1.2;
export const FATOR_BASE = 0.95;

interface Token { tipo: 'quebra' | 'espaco' | 'palavra'; texto: string; trozo?: Trozo; largura: number }

function tokens(trozos: Trozo[], medir: Medir): Token[] {
  const out: Token[] = [];
  for (const t of trozos) {
    for (const m of t.texto.matchAll(/\n|[ ]+|[^ \n]+/g)) {
      const s = m[0];
      if (s === '\n') { out.push({ tipo: 'quebra', texto: s, trozo: t, largura: 0 }); continue; }
      const tipo = s[0] === ' ' ? 'espaco' : 'palavra';
      out.push({ tipo, texto: s, trozo: t, largura: medir(t.font, t.tamanho, s) });
    }
  }
  return out;
}

function pedacoDe(tok: Token, texto: string, largura: number): Pedaco {
  const t = tok.trozo!;
  return { texto, font: t.font, tamanho: t.tamanho, cor: t.cor, link: t.link, sublinhado: t.sublinhado, riscado: t.riscado, elevacao: t.elevacao, largura, espaco: tok.tipo === 'espaco' };
}

function fechar(pedacos: Pedaco[], tamanhoVazio: number, ultima: boolean): Linha {
  let largura = 0; let maior = 0;
  for (const p of pedacos) { largura += p.largura; if (p.tamanho > maior) maior = p.tamanho; }
  if (maior === 0) maior = tamanhoVazio;
  return { pedacos, largura, altura: maior * FATOR_LINHA, asc: maior * FATOR_BASE, ultima };
}

/**
 * Quebra os trozos (um parágrafo) em linhas. `larguras.primeira` vale para a 1ª linha (recuo da primeira linha),
 * `larguras.demais` para as outras. Parágrafo vazio ainda gera uma linha (para manter o espaçamento).
 */
export function quebrar(trozos: Trozo[], larguras: { primeira: number; demais: number }, medir: Medir, tamanhoVazio = 11): Linha[] {
  const linhas: Linha[] = [];
  const toks = tokens(trozos, medir);
  let atual: Pedaco[] = [];
  let larg = 0;
  let pend: Pedaco[] = [];
  let pendLarg = 0;
  const limite = () => (linhas.length === 0 ? larguras.primeira : larguras.demais);
  const fecharLinha = () => { linhas.push(fechar(atual, tamanhoVazio, false)); atual = []; larg = 0; pend = []; pendLarg = 0; };

  for (const tok of toks) {
    if (tok.tipo === 'quebra') { fecharLinha(); continue; }
    if (tok.tipo === 'espaco') {
      if (atual.length === 0) continue;                    // espaço no início da linha não conta
      pend.push(pedacoDe(tok, tok.texto, tok.largura)); pendLarg += tok.largura;
      continue;
    }
    // palavra
    if (atual.length > 0 && larg + pendLarg + tok.largura <= limite()) {
      for (const p of pend) atual.push(p);
      atual.push(pedacoDe(tok, tok.texto, tok.largura));
      larg += pendLarg + tok.largura; pend = []; pendLarg = 0;
      continue;
    }
    if (atual.length > 0) fecharLinha();
    if (tok.largura <= limite()) {
      atual.push(pedacoDe(tok, tok.texto, tok.largura)); larg = tok.largura;
      continue;
    }
    // palavra maior que a linha: corta por caractere (sempre avança, mesmo que um caractere não caiba)
    let parte = '';
    for (const ch of tok.texto) {
      const cand = parte + ch;
      const w = medir(tok.trozo!.font, tok.trozo!.tamanho, cand);
      if (parte !== '' && w > limite()) {
        atual.push(pedacoDe(tok, parte, medir(tok.trozo!.font, tok.trozo!.tamanho, parte)));
        larg = medir(tok.trozo!.font, tok.trozo!.tamanho, parte);
        fecharLinha();
        parte = ch;
      } else parte = cand;
    }
    if (parte !== '') { atual.push(pedacoDe(tok, parte, medir(tok.trozo!.font, tok.trozo!.tamanho, parte))); larg = medir(tok.trozo!.font, tok.trozo!.tamanho, parte); }
  }
  if (atual.length > 0 || linhas.length === 0) linhas.push(fechar(atual, tamanhoVazio, false));
  if (linhas.length > 0) linhas[linhas.length - 1].ultima = true;
  return linhas;
}
