// tests/lia-odt-mesclas.test.ts : correção do motor (Lia, 11/12/2026), item 5 do pedido do Ale.
// O ODT grava a mesclagem de células (number-columns-spanned e number-rows-spanned) e, para cada posição coberta,
// table:covered-table-cell, como o ODF exige. Sem isso, "Total" e "Obs" caíam uma coluna à esquerda (PDF 07).
// Roda com: node tests/lia-odt-mesclas.test.ts
import assert from 'node:assert/strict';
import { criarCtx } from '../src/core/convert/ctx.ts';
import { escritor as odt } from '../src/core/convert/escritores/odt.ts';
import { abrirZip } from '../src/core/convert/zip/ler.ts';
import { lerXml, type No } from '../src/core/convert/xml/sax.ts';
import { docVazio, PAGINA_A4 } from '../src/core/convert/modelo.ts';
import type { Bloco, Celula, DocModel, Tabela } from '../src/core/convert/modelo.ts';
import type { ArquivoSaida, Saida } from '../src/core/convert/contrato.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

const cel = (t: string, extra: Partial<Celula> = {}): Celula => ({ blocos: [{ tipo: 'p', trechos: [{ texto: t }] }], ...extra });

function docComTabela(t: Tabela): DocModel {
  const doc = docVazio('fluxo', PAGINA_A4);
  const blocos: Bloco[] = [t];
  doc.conteudo = { forma: 'fluxo', pagina: PAGINA_A4, blocos };
  return doc;
}

/** Escreve o ODT e devolve o content.xml já lido. */
async function contentXml(doc: DocModel): Promise<No> {
  const partes: Uint8Array[] = [];
  const saida: Saida = {
    arquivo(_nome: string, _mime: string): ArquivoSaida {
      return {
        async escrever(p: Uint8Array) { partes.push(p.slice(0)); },
        async fechar() {},
      };
    },
  };
  const ctx = criarCtx({
    nomeBase: 'Teste', conferir: () => undefined, ceder: async () => undefined, progresso: () => undefined,
    imagens: new Map(), lerFonte: async () => { throw new Error('sem fonte'); },
  });
  await odt.escrever(doc, {}, ctx, saida);
  const total = partes.reduce((s, p) => s + p.length, 0);
  const bytes = new Uint8Array(total);
  let o = 0;
  for (const p of partes) { bytes.set(p, o); o += p.length; }
  const zip = abrirZip(bytes);
  const entrada = zip.entradas.find(e => e.nome === 'content.xml');
  assert.ok(entrada, 'content.xml existe');
  return lerXml(new TextDecoder('utf-8').decode(zip.ler(entrada!.nome)));
}

/** Lista de linhas do content.xml: para cada célula, o tipo ('cell' ou 'covered'), os spans e o texto. */
function linhasDaTabela(raiz: No): { tipo: string; cs: number; rs: number; texto: string }[][] {
  const tabela = (function achar(n: No): No | null {
    if (n.nome === 'table:table') return n;
    for (const f of n.filhos) if (typeof f !== 'string') { const r = achar(f); if (r) return r; }
    return null;
  })(raiz);
  assert.ok(tabela, 'há uma table:table');
  const linhas: { tipo: string; cs: number; rs: number; texto: string }[][] = [];
  for (const l of tabela!.filhos) {
    if (typeof l === 'string' || l.nome !== 'table:table-row') continue;
    const linha: { tipo: string; cs: number; rs: number; texto: string }[] = [];
    for (const c of l.filhos) {
      if (typeof c === 'string') continue;
      if (c.nome !== 'table:table-cell' && c.nome !== 'table:covered-table-cell') continue;
      const cs = Number(c.atributos['table:number-columns-spanned'] ?? 1);
      const rs = Number(c.atributos['table:number-rows-spanned'] ?? 1);
      linha.push({ tipo: c.nome === 'table:table-cell' ? 'cell' : 'covered', cs, rs, texto: textoDe(c) });
    }
    linhas.push(linha);
  }
  return linhas;
}

function textoDe(n: No): string {
  let s = '';
  const andar = (x: No): void => { for (const f of x.filhos) { if (typeof f === 'string') s += f; else andar(f); } };
  andar(n);
  return s.trim();
}

/* ============================== mesclagem ============================== */

await test('mescla de 2 colunas no cabeçalho: number-columns-spanned na âncora e covered-table-cell logo depois', async () => {
  const t: Tabela = {
    tipo: 'tabela', larguras: [100, 100, 100], cabecalho: 1,
    linhas: [
      [cel('Resumo do trimestre', { colunas: 2 }), cel('Obs')],
      [cel('Jan'), cel('Fev'), cel('Total')],
    ],
  };
  const raiz = await contentXml(docComTabela(t));
  const linhas = linhasDaTabela(raiz);
  assert.equal(linhas.length, 2);
  // Linha 1: âncora (2 colunas) + coberta + "Obs" na terceira posição
  assert.deepEqual(linhas[0].map(c => [c.tipo, c.cs]), [['cell', 2], ['covered', 1], ['cell', 1]], 'âncora, coberta, Obs');
  assert.equal(linhas[0][0].texto, 'Resumo do trimestre');
  assert.equal(linhas[0][2].texto, 'Obs', '"Obs" fica na coluna 3 (não cai para a 2)');
  assert.deepEqual(linhas[1].map(c => c.texto), ['Jan', 'Fev', 'Total'], 'linha de baixo sem mescla');
});

await test('mescla vertical (2 linhas): number-rows-spanned na âncora e covered-table-cell na linha de baixo', async () => {
  const t: Tabela = {
    tipo: 'tabela', larguras: [100, 100], cabecalho: 0,
    linhas: [
      [cel('Grupo', { linhas: 2 }), cel('A')],
      [cel('B')],
    ],
  };
  const raiz = await contentXml(docComTabela(t));
  const linhas = linhasDaTabela(raiz);
  assert.deepEqual(linhas[0].map(c => [c.tipo, c.rs]), [['cell', 2], ['cell', 1]]);
  assert.deepEqual(linhas[1].map(c => c.tipo), ['covered', 'cell'], 'a posição da mescla vertical vira coberta na linha de baixo');
  assert.equal(linhas[1][1].texto, 'B');
});

await test('tabela sem mescla: nenhum spans e nenhuma célula coberta (igual ao que era)', async () => {
  const t: Tabela = { tipo: 'tabela', larguras: [100, 100], cabecalho: 0, linhas: [[cel('a'), cel('b')], [cel('c'), cel('d')]] };
  const raiz = await contentXml(docComTabela(t));
  const todas = linhasDaTabela(raiz).flat();
  assert.equal(todas.length, 4);
  assert.ok(todas.every(c => c.tipo === 'cell' && c.cs === 1 && c.rs === 1), 'nada mesclado');
});

console.log(`\nlia-odt-mesclas: ${passed} ok, ${failed} falharam`);
if (failed > 0) process.exit(1);
