// tests/convert-analise.test.ts : análise de estrutura do modo "Texto editável" (Fase C, pacote C04, Tito).
// Roda com: node tests/convert-analise.test.ts
// Páginas CRUAS sintéticas (sem pdf.js) → blocos esperados: 1 e 2 colunas, títulos, listas, tabelas com e sem
// borda, cabeçalho repetido, hífen, etiquetas de estrutura, figuras; e casos hostis (NaN, páginas vazias,
// cancelamento, teto de páginas) e 100 mil itens dentro do tempo (tests/tempo.ts).
import assert from 'node:assert/strict';
import { LIMITES } from '../src/core/convert/limites.ts';
import { ConvertError } from '../src/core/convert/erros.ts';
import { analisador, analisarPaginas } from '../src/core/convert/analise/index.ts';
import type { Ctx, ItemTexto, PaginaCrua, Traco } from '../src/core/convert/contrato.ts';
import type { Bloco, ImagemDoc, Paragrafo, Tabela, Titulo } from '../src/core/convert/modelo.ts';
import { medir, dentroDoLimite, explica } from './tempo.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

/* ============================== ajudantes ============================== */

/** Um item de texto. `base` é a linha de base; o topo fica `tam * 0.8` acima dela. Largura: 0,5 em por caractere. */
function it(texto: string, x: number, base: number, tam = 10, extra: Partial<ItemTexto> = {}): ItemTexto {
  return {
    texto, x, y: base - tam * 0.8, largura: texto.length * tam * 0.5, altura: tam, tamanho: tam, fonte: 'Arial',
    negrito: false, italico: false, rotacao: 0, base, ...extra,
  };
}

function pagina(itens: ItemTexto[], tracos: Traco[] = [], indice = 0, extra: Partial<PaginaCrua> = {}): PaginaCrua {
  return { indice, largura: 595, altura: 842, itens, tracos, imagens: [], ...extra };
}

/** Quebra um texto em linhas de no máximo `colunas` caracteres (greedy, como um editor). */
function quebrar(texto: string, colunas: number): string[] {
  const linhas: string[] = [];
  let atual = '';
  for (const palavra of texto.split(' ').filter(p => p.length > 0)) {
    if (!atual) atual = palavra;
    else if (atual.length + 1 + palavra.length <= colunas) atual += ' ' + palavra;
    else { linhas.push(atual); atual = palavra; }
  }
  if (atual) linhas.push(atual);
  return linhas;
}

/** Ctx de teste: conta conferências e avisos; `corte` faz `conferir` lançar CANCELADO na N-ésima chamada. */
function ctxFalso(corte = Infinity) {
  const avisos: string[] = [];
  let conferencias = 0;
  const ctx: Ctx = {
    limites: LIMITES,
    nomeBase: 'teste',
    conferir() { conferencias++; if (conferencias > corte) throw new ConvertError('CANCELADO'); },
    async ceder() {},
    progresso() {},
    aviso(codigo) { avisos.push(codigo); },
    async imagem() { throw new Error('não usado nestes testes'); },
    async fonte() { throw new Error('não usado nestes testes'); },
    paginas() {},
  };
  return { ctx, avisos };
}

async function rejeita(p: Promise<unknown>, codigo: string): Promise<void> {
  try { await p; } catch (e) {
    assert.ok(e instanceof ConvertError, `esperava ConvertError, veio ${e}`);
    assert.equal(e.codigo, codigo);
    return;
  }
  throw new Error(`deveria ter rejeitado com ${codigo}`);
}

const textoDo = (b: Bloco): string => {
  if (b.tipo === 'p' || b.tipo === 'titulo') return b.trechos.map(t => t.texto).join('');
  return '';
};

/** Parágrafo que aparece com esse texto (começando por ele). */
const comeca = (blocos: Bloco[], trecho: string) => blocos.find(b => textoDo(b).startsWith(trecho));

/* ============================== colunas e parágrafos ============================== */

await test('uma coluna: parágrafo com recuo abre um novo parágrafo; linhas cheias se juntam', async () => {
  const L = quebrar('Primeira frase do corpo do texto com palavras suficientes para encher a linha inteira aqui', 40);
  const M = quebrar('Segundo paragrafo começa com recuo e também tem palavras suficientes para encher a linha', 40);
  const itens: ItemTexto[] = [];
  L.forEach((t, i) => itens.push(it(t, 72, 100 + i * 14)));
  M.forEach((t, i) => itens.push(it(t, i === 0 ? 90 : 72, 100 + (L.length + i) * 14)));
  const doc = await analisarPaginas([pagina(itens)], ctxFalso().ctx);
  assert.equal(doc.conteudo.forma, 'fluxo');
  const blocos = doc.conteudo.forma === 'fluxo' ? doc.conteudo.blocos : [];
  assert.equal(blocos.length, 2, 'dois parágrafos');
  assert.equal(textoDo(blocos[0]), L.join(' '));
  assert.equal(textoDo(blocos[1]), M.join(' '));
  assert.deepEqual((blocos[1] as Paragrafo).recuo, { primeira: 18 });
});

await test('duas colunas: a coluna esquerda vem inteira antes da direita; título largo fica antes das duas', async () => {
  // 6 linhas por coluna: abaixo de 5 linhas por lado o vão não vale (tabela curta e coluna curta têm a mesma forma).
  const esq = quebrar('Texto da coluna esquerda com várias palavras para a linha ficar bem cheia e natural. '.repeat(2), 40);
  const dir = quebrar('Texto da coluna direita com outras palavras para a linha ficar cheia e completa também. '.repeat(2), 40);
  const itens: ItemTexto[] = [it('Um título que atravessa as duas colunas da página inteira', 72, 60, 12)];
  esq.forEach((t, i) => itens.push(it(t, 72, 100 + i * 14)));
  dir.forEach((t, i) => itens.push(it(t, 320, 100 + i * 14)));
  const doc = await analisarPaginas([pagina(itens)], ctxFalso().ctx);
  const blocos = doc.conteudo.forma === 'fluxo' ? doc.conteudo.blocos : [];
  assert.equal(blocos[0].tipo, 'titulo', 'título primeiro');
  assert.equal(textoDo(blocos[1]), esq.join(' '), 'coluna esquerda inteira');
  assert.equal(textoDo(blocos[2]), dir.join(' '), 'depois a coluna direita');
});

/* ============================== títulos e listas ============================== */

await test('títulos: 16 pt e 13 pt isolados viram níveis 1 e 2; negrito curto isolado vira nível 3', async () => {
  const itens: ItemTexto[] = [
    it('Capítulo Um', 72, 60, 16),
    it('Esta é a primeira frase do corpo do capítulo, com texto suficiente.', 72, 100),
    it('Seção', 72, 170, 13),
    it('Continua o texto do corpo logo abaixo da seção, sem nenhuma pausa.', 72, 200),
    it('Nota', 72, 270, 10, { negrito: true }),
    it('Corpo final da nota, que não é título porque é longo o bastante.', 72, 300),
  ];
  const doc = await analisarPaginas([pagina(itens)], ctxFalso().ctx);
  const blocos = doc.conteudo.forma === 'fluxo' ? doc.conteudo.blocos : [];
  const titulos = blocos.filter((b): b is Titulo => b.tipo === 'titulo');
  assert.deepEqual(titulos.map(t => [t.nivel, textoDo(t)]), [[1, 'Capítulo Um'], [2, 'Seção'], [3, 'Nota']]);
});

await test('listas: marcadores viram lista não ordenada; continuação com recuo fica no item; número abre lista ordenada', async () => {
  const itens: ItemTexto[] = [
    it('• Primeiro item', 72, 100),
    it('• Segundo item', 72, 114),
    it('continuação do segundo item', 84, 128),
    it('1. Passo um', 72, 170),
    it('2. Passo dois', 72, 184),
  ];
  const doc = await analisarPaginas([pagina(itens)], ctxFalso().ctx);
  const blocos = doc.conteudo.forma === 'fluxo' ? doc.conteudo.blocos : [];
  assert.equal(blocos.length, 2, 'duas listas');
  const [a, b] = blocos as { tipo: string; ordenada: boolean; itens: { blocos: Bloco[] }[] }[];
  assert.equal(a.tipo, 'lista');
  assert.equal(a.ordenada, false);
  assert.equal(a.itens.length, 2);
  assert.equal(textoDo(a.itens[0].blocos[0]), 'Primeiro item', 'marcador tirado do texto');
  assert.equal(textoDo(a.itens[1].blocos[0]), 'Segundo item continuação do segundo item');
  assert.equal(b.ordenada, true);
  assert.deepEqual(b.itens.map(i => textoDo(i.blocos[0])), ['Passo um', 'Passo dois']);
});

await test('hífen de quebra: "abre-" + "viação" vira "abreviação"', async () => {
  const itens: ItemTexto[] = [
    it('Texto com uma palavra que foi abre-', 72, 100),
    it('viada na quebra de linha do texto', 72, 114),
  ];
  const doc = await analisarPaginas([pagina(itens)], ctxFalso().ctx);
  const blocos = doc.conteudo.forma === 'fluxo' ? doc.conteudo.blocos : [];
  assert.equal(textoDo(blocos[0]), 'Texto com uma palavra que foi abreviada na quebra de linha do texto');
});

await test('alinhamento: linha única centralizada vira "centro"; linha colada à direita vira "direita"', async () => {
  // Duas linhas de largura total fixam a margem (72) e o lado direito (520) da área de texto.
  const itens: ItemTexto[] = [
    it('Texto de referência que vai da margem esquerda até a direita da página inteira aqui', 72, 60),
    it('Linha no meio', 263.5, 100),     // 13 caracteres = 65 pt, centro em 296 = meio da área (72 a 520)
    it('Linha à direita', 445, 300),     // 15 caracteres = 75 pt, termina em 520
    it('Texto inicial que começa a margem', 72, 200),
    it('Texto de referência que vai até o final da margem direita', 72, 260),
  ];
  const doc = await analisarPaginas([pagina(itens)], ctxFalso().ctx);
  const blocos = doc.conteudo.forma === 'fluxo' ? doc.conteudo.blocos : [];
  const centro = blocos.find(b => textoDo(b) === 'Linha no meio') as Paragrafo | undefined;
  assert.ok(centro, 'parágrafo centralizado');
  assert.equal(centro!.alinhamento, 'centro');
  const direita = blocos.find(b => textoDo(b) === 'Linha à direita') as Paragrafo | undefined;
  assert.ok(direita, 'parágrafo à direita');
  assert.equal(direita!.alinhamento, 'direita');
});

/* ============================== tabelas ============================== */

await test('tabela com bordas: grade 3x2 pelos traços; célula mesclada quando falta a divisória', async () => {
  // Colunas x = 72, 172, 272. Linhas y = 100, 120, 140, 160. Divisória vertical do meio só nas linhas 2 e 3.
  const tracos: Traco[] = [
    { x1: 72, y1: 100, x2: 272, y2: 100 }, { x1: 72, y1: 120, x2: 272, y2: 120 },
    { x1: 72, y1: 140, x2: 272, y2: 140 }, { x1: 72, y1: 160, x2: 272, y2: 160 },
    { x1: 72, y1: 100, x2: 72, y2: 160 }, { x1: 272, y1: 100, x2: 272, y2: 160 },
    { x1: 172, y1: 120, x2: 172, y2: 160 },
  ];
  const itens: ItemTexto[] = [
    it('A1', 110, 114),                 // linha 1, mesclada (colunas 1 e 2)
    it('B1', 100, 134), it('B2', 200, 134),
    it('C1', 100, 154), it('C2', 200, 154),
    it('Texto depois da tabela', 72, 200),
  ];
  const doc = await analisarPaginas([pagina(itens, tracos)], ctxFalso().ctx);
  const blocos = doc.conteudo.forma === 'fluxo' ? doc.conteudo.blocos : [];
  const tab = blocos[0] as Tabela;
  assert.equal(tab.tipo, 'tabela');
  assert.deepEqual(tab.larguras, [100, 100]);
  assert.equal(tab.linhas.length, 3);
  assert.equal(tab.linhas[0].length, 1, 'linha 1 tem uma célula só');
  assert.equal(tab.linhas[0][0].colunas, 2, 'célula mesclada em 2 colunas');
  assert.equal(textoDo(tab.linhas[0][0].blocos[0]), 'A1');
  assert.deepEqual(tab.linhas[1].map(c => textoDo(c.blocos[0])), ['B1', 'B2']);
  assert.deepEqual(tab.linhas[2].map(c => textoDo(c.blocos[0])), ['C1', 'C2']);
  assert.equal(textoDo(blocos[1]), 'Texto depois da tabela', 'texto fora da tabela continua no fluxo');
});

await test('tabela sem bordas: 3 linhas alinhadas por partes viram tabela, SEM aviso (tabela limpa; regra do Ale, 11/12/2026)', async () => {
  const itens: ItemTexto[] = [
    it('Lista de funcionários', 72, 80),
    it('Nome', 72, 100), it('Idade', 200, 100),
    it('Ana', 72, 114), it('31', 200, 114),
    it('Bruno', 72, 128), it('45', 200, 128),
  ];
  const { ctx, avisos } = ctxFalso();
  const doc = await analisarPaginas([pagina(itens)], ctx);
  const blocos = doc.conteudo.forma === 'fluxo' ? doc.conteudo.blocos : [];
  const tab = blocos.find(b => b.tipo === 'tabela') as Tabela | undefined;
  assert.ok(tab, 'tabela encontrada');
  assert.deepEqual(tab!.linhas.map(l => l.map(c => textoDo(c.blocos[0]))), [['Nome', 'Idade'], ['Ana', '31'], ['Bruno', '45']]);
  assert.ok(tab!.linhas.every(l => l.every(c => c.colunas === undefined)), 'sem mesclagem');
  assert.equal(textoDo(blocos[0]), 'Lista de funcionários', 'texto antes da tabela');
  assert.ok(!avisos.includes('TABELA_INCERTA'), 'tabela limpa: nenhum aviso de incerteza');
  assert.ok(!doc.avisos.some(a => a.codigo === 'TABELA_INCERTA'), 'resumo sem aviso de incerteza');
});

/* ============================== cabeçalho e rodapé ============================== */

await test('cabeçalho e rodapé repetidos em 3 páginas recebem papel; o corpo não', async () => {
  const paginas: PaginaCrua[] = [0, 1, 2].map(i => pagina([
    it('Relatório Anual', 72, 40, 9),
    it(`Página ${i + 1}`, 280, 800, 9),
    it(`Corpo da página ${i + 1}, com frase que não se repete em nenhuma das outras páginas.`, 72, 120),
  ], [], i));
  const doc = await analisarPaginas(paginas, ctxFalso().ctx);
  const blocos = doc.conteudo.forma === 'fluxo' ? doc.conteudo.blocos : [];
  const papeis = blocos.filter((b): b is Paragrafo => b.tipo === 'p' && b.papel !== undefined);
  assert.equal(papeis.filter(b => b.papel === 'cabecalho').length, 3, 'cabeçalho em todas as páginas');
  assert.equal(papeis.filter(b => b.papel === 'rodape').length, 3, 'rodapé em todas as páginas');
  assert.equal(blocos.filter(b => b.tipo === 'p' && b.papel === undefined).length, 3, 'corpo sem papel');
});

/* ============================== etiquetas e figuras ============================== */

await test('etiquetas de estrutura mandam: H2 vira título mesmo sem ser grande; P não vira título mesmo grande', async () => {
  const itens: ItemTexto[] = [
    it('Introdução', 72, 100, 10),
    it('Texto qualquer do corpo da introdução com algumas palavras.', 72, 114, 10),
    it('Grande mas parágrafo', 72, 200, 18),
    it('Outro texto do corpo com palavras a seguir.', 72, 240, 10),
  ];
  const etiquetas = [
    { tipo: 'H2', x: 60, y: 90, largura: 300, altura: 16 },
    { tipo: 'P', x: 60, y: 190, largura: 300, altura: 30 },
  ];
  const doc = await analisarPaginas([pagina(itens, [], 0, { etiquetas })], ctxFalso().ctx);
  const blocos = doc.conteudo.forma === 'fluxo' ? doc.conteudo.blocos : [];
  const t = blocos.find(b => b.tipo === 'titulo') as Titulo | undefined;
  assert.ok(t, 'título');
  assert.equal(t!.nivel, 2);
  assert.equal(textoDo(t!), 'Introdução');
  assert.ok(!blocos.some(b => b.tipo === 'titulo' && textoDo(b) === 'Grande mas parágrafo'), 'P não é título');
});

await test('figura vetorial: sem recorte vira aviso; com recorte vira Figura com a imagem no documento', async () => {
  // 25 diagonais que se cruzam numa região de 120 x 120 pt, sem texto: uma figura.
  const tracos: Traco[] = [];
  for (let i = 0; i < 25; i++) tracos.push({ x1: 100 + i * 4, y1: 300, x2: 100 + i * 4 + 120, y2: 420 });
  const semRecorte = ctxFalso();
  const d1 = await analisarPaginas([pagina([it('Legenda', 72, 500)], tracos)], semRecorte.ctx);
  assert.ok(semRecorte.avisos.includes('CONTEUDO_NAO_SUPORTADO'), 'sem recorte: aviso');
  assert.ok(!(d1.conteudo.forma === 'fluxo' && d1.conteudo.blocos.some(b => b.tipo === 'imagem')), 'sem recorte: sem figura');

  const id = 'abc123';
  const img: ImagemDoc = { id, mime: 'image/png', bytes: new Uint8Array([1]), largura: 120, altura: 120 };
  const d2 = await analisarPaginas([pagina([it('Legenda', 72, 500)], tracos)], ctxFalso().ctx, {
    recortar: async () => img,
  });
  const blocos = d2.conteudo.forma === 'fluxo' ? d2.conteudo.blocos : [];
  const fig = blocos.find(b => b.tipo === 'imagem');
  assert.ok(fig, 'figura no fluxo');
  assert.equal(d2.imagens.get(id), img, 'imagem guardada no modelo');
});

await test('imagem da página: com o mapa de imagens vira Figura; sem mapa vira aviso', async () => {
  const img: ImagemDoc = { id: 'foto1', mime: 'image/jpeg', bytes: new Uint8Array([9]), largura: 200, altura: 100 };
  const pag = pagina([it('Texto', 72, 60)], [], 0, { imagens: [{ imagem: 'foto1', x: 72, y: 100, largura: 200, altura: 100 }] });
  const com = await analisarPaginas([pag], ctxFalso().ctx, { imagens: new Map([['foto1', img]]) });
  const blocos = com.conteudo.forma === 'fluxo' ? com.conteudo.blocos : [];
  const fig = blocos.find(b => b.tipo === 'imagem') as Bloco & { imagem: string; largura: number } | undefined;
  assert.ok(fig && fig.imagem === 'foto1' && fig.largura === 200);
  assert.equal(com.imagens.get('foto1'), img);
  const sem = ctxFalso();
  await analisarPaginas([pag], sem.ctx);
  assert.ok(sem.avisos.includes('CONTEUDO_NAO_SUPORTADO'));
});

/* ============================== casos hostis ============================== */

await test('itens inválidos (NaN, infinito, vazio, nulo) são descartados sem erro; o resto é analisado', async () => {
  const bons = [it('Texto válido que deve sobrar no documento', 72, 100), it('Segunda linha válida também', 72, 114)];
  const ruins: unknown[] = [
    { ...bons[0], x: NaN }, { ...bons[0], y: Infinity }, { ...bons[0], texto: '   ' },
    null, 42, { texto: 7 },
  ];
  const doc = await analisarPaginas([pagina([...bons, ...(ruins as ItemTexto[])])], ctxFalso().ctx);
  const blocos = doc.conteudo.forma === 'fluxo' ? doc.conteudo.blocos : [];
  assert.equal(blocos.length, 1);
  assert.equal(textoDo(blocos[0]), 'Texto válido que deve sobrar no documento Segunda linha válida também');
});

await test('páginas vazias e lista de páginas vazia: fluxo sem blocos, A4 por padrão', async () => {
  const d0 = await analisarPaginas([], ctxFalso().ctx);
  assert.equal(d0.conteudo.forma, 'fluxo');
  assert.deepEqual(d0.conteudo.forma === 'fluxo' ? d0.conteudo.blocos : null, []);
  const d1 = await analisarPaginas([pagina([]), pagina([], [], 1)], ctxFalso().ctx);
  assert.ok(d1.conteudo.forma === 'fluxo' && d1.conteudo.blocos.length === 0);
});

await test('cancelamento no meio: a análise rejeita com CANCELADO', async () => {
  // 5 000 itens: a montagem das linhas confere o cancelamento a cada 2 000, então o corte acontece no meio.
  const itens: ItemTexto[] = [];
  for (let i = 0; i < 5000; i++) itens.push(it(`L${i}`, 72, 100 + (i % 60) * 14 + Math.floor(i / 60) * 900));
  await rejeita(analisarPaginas([pagina(itens)], ctxFalso(2).ctx), 'CANCELADO');
});

await test('teto de páginas: mais de 2 000 páginas no modo texto recusa com PAGINAS_DEMAIS', async () => {
  const muitas = Array.from({ length: LIMITES.paginas.texto + 1 }, (_, i) => pagina([], [], i));
  await rejeita(analisarPaginas(muitas, ctxFalso().ctx), 'PAGINAS_DEMAIS');
});

await test('entrada que não é lista: INVALIDO; adaptador só aceita a forma fluxo', async () => {
  await rejeita(analisarPaginas(null as unknown as PaginaCrua[], ctxFalso().ctx), 'INVALIDO');
  await rejeita(analisador.analisar([], 'fixo', {}, ctxFalso().ctx), 'NAO_SUPORTADO');
  const conteudo = await analisador.analisar([pagina([it('Oi', 72, 100)])], 'fluxo', {}, ctxFalso().ctx);
  assert.equal(conteudo.forma, 'fluxo');
});

await test('100 mil itens em 50 páginas dentro do tempo (tests/tempo.ts)', async () => {
  const paginas: PaginaCrua[] = [];
  for (let p = 0; p < 50; p++) {
    const itens: ItemTexto[] = [];
    for (let l = 0; l < 200; l++) {
      const base = 60 + l * 14;
      for (let k = 0; k < 10; k++) {
        const x = k % 2 === 0 ? 72 + (k / 2) * 40 : 320 + ((k - 1) / 2) * 40;
        itens.push(it(`pal${k}`, x, base));
      }
    }
    paginas.push(pagina(itens, [], p));
  }
  const m = await medir(() => analisarPaginas(paginas, ctxFalso().ctx));
  assert.ok(m.valor.conteudo.forma === 'fluxo' && m.valor.conteudo.blocos.length > 0, 'produziu blocos');
  assert.ok(dentroDoLimite(m, 6000), explica(m, 6000));
});

console.log(`\nconvert-analise: ${passed} ok, ${failed} falharam`);
process.exit(failed ? 1 : 0);
