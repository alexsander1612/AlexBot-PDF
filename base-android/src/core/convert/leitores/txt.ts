/**
 * Fase C (C12, Nina): leitor de TXT → DocModel 'fluxo'. Próprio, sem biblioteca. RODA NO WORKER.
 *
 * - Texto: BOM UTF-8/UTF-16 respeitado; sem BOM, UTF-8 estrito, senão Windows-1252 (comum-web.ts).
 * - Parágrafo = bloco de linhas separado por linha em branco. As linhas de um parágrafo continuam juntas, com
 *   quebra forçada entre elas (um endereço ou um poema mantém as linhas).
 * - Controles são tirados; fim de linha CRLF/CR vira LF. Tamanho conferido com o teto de texto (20 MB).
 */
import type { Bloco, Ctx, DocModel, Leitor, OpcoesEntrada } from '../contrato.ts';
import { docVazio, PAGINA_A4 } from '../modelo.ts';
import { reconhecer } from '../formatos.ts';
import { conferirTamanho } from '../limites.ts';
import { decodificarTexto, limparControles, normalizarFinais } from './comum-web.ts';

const CEDER_A_CADA = 2000;

export const leitor: Leitor = {
  formato: 'txt',
  reconhece: (inicio, nome) => reconhecer(inicio, nome) === 'txt',
  async ler(bytes: Uint8Array, _opcoes: OpcoesEntrada, ctx: Ctx): Promise<DocModel> {
    conferirTamanho('txt', bytes.length);
    ctx.conferir();
    const texto = limparControles(normalizarFinais(decodificarTexto(bytes)));
    const linhas = texto.split('\n');
    const blocos: Bloco[] = [];
    let atual: string[] = [];
    const fechar = (): void => {
      if (atual.length === 0) return;
      const t = atual.map(l => l.replace(/[ \t]+$/, '')).join('\n');
      atual = [];
      if (t.trim() !== '') blocos.push({ tipo: 'p', trechos: [{ texto: t }] });
    };
    for (let i = 0; i < linhas.length; i++) {
      if (i % CEDER_A_CADA === 0) {
        await ctx.ceder();
        ctx.progresso(i, linhas.length);
      }
      const l = linhas[i];
      if (l.trim() === '') fechar();
      else atual.push(l);
    }
    fechar();
    const doc = docVazio('fluxo');
    doc.conteudo = { forma: 'fluxo', pagina: PAGINA_A4, blocos };
    return doc;
  },
};
