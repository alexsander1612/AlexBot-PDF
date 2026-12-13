// tests/lia-rotacao.test.ts : correção do motor (Lia, 11/12/2026), item 4 do pedido do Ale.
// Página girada 90 ou 270 graus: a análise tem de dar o MESMO resultado da mesma página na horizontal. Montamos a
// página de referência (horizontal) e a página girada (como o pdf.js entrega: coordenadas da tela, com o giro de
// cada texto) e comparamos os blocos. Roda com: node tests/lia-rotacao.test.ts
import assert from 'node:assert/strict';
import { analisarPaginas } from '../src/core/convert/analise/index.ts';
import { giroDominante, paraSentidoDeLeitura } from '../src/core/convert/analise/rotacao.ts';
import type { Ctx, ItemTexto, PaginaCrua } from '../src/core/convert/contrato.ts';
import type { Bloco } from '../src/core/convert/modelo.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

function it(texto: string, x: number, base: number, tam = 10, rotacao = 0): ItemTexto {
  return {
    texto, x, y: base - tam * 0.8, largura: texto.length * tam * 0.5, altura: tam, tamanho: tam, fonte: 'Helvetica',
    negrito: false, italico: false, rotacao, base,
  };
}

/** Página de referência, na horizontal: um título, um parágrafo e uma tabela sem bordas de 5 linhas. */
function referencia(): PaginaCrua {
  const itens: ItemTexto[] = [it('Relatório de teste', 72, 60, 14), it('Texto corrido do corpo da página, na horizontal.', 72, 100), it('Segunda linha do corpo.', 72, 116)];
  const linhas: [string, string, string][] = [['Item', 'Quantidade', 'Preço'], ['Caneta', '12', '2,50'], ['Lápis', '5', '1,25'], ['Borracha', '30', '0,90'], ['Régua', '7', '3,10']];
  linhas.forEach(([a, b, c], k) => {
    const base = 200 + k * 16;
    itens.push(it(a, 72, base), it(b, 250, base), it(c, 400, base));
  });
  return { indice: 0, largura: 595, altura: 842, itens, tracos: [], imagens: [] };
}

/** A mesma página vista girada (como o pdf.js entrega): cada item leva o giro `graus` no quadro da tela. */
function girada(p: PaginaCrua, graus: 90 | 270): PaginaCrua {
  const rad = (graus * Math.PI) / 180;
  const c = Math.cos(rad), s = Math.sin(rad);
  // Inversa do giro de volta: (u, w) → (c·u − s·w, s·u + c·w)
  const tela = (x: number, y: number): [number, number] => [c * x - s * y, s * x + c * y];
  const cantos = [tela(0, 0), tela(p.largura, 0), tela(p.largura, p.altura), tela(0, p.altura)];
  const minX = Math.min(...cantos.map(q => q[0])), minY = Math.min(...cantos.map(q => q[1]));
  const maxX = Math.max(...cantos.map(q => q[0])), maxY = Math.max(...cantos.map(q => q[1]));
  const ponto = (x: number, y: number): [number, number] => { const [u, v] = tela(x, y); return [u - minX, v - minY]; };
  const itens: ItemTexto[] = p.itens.map(it => {
    const base = it.base ?? it.y;
    const [ox, oy] = ponto(it.x, base);
    return { ...it, x: ox, base: oy, y: oy - (base - it.y), rotacao: graus };
  });
  return { indice: 0, largura: maxX - minX, altura: maxY - minY, itens, tracos: [], imagens: [] };
}

const ctx = { conferir() {}, progresso() {}, async ceder() {}, aviso() {} } as unknown as Ctx;

/** Resumo comparável dos blocos: tipo e texto (tabelas: linhas de texto). */
function resumo(blocos: Bloco[]): unknown[] {
  return blocos.map(b => {
    if (b.tipo === 'tabela') return ['tabela', b.linhas.map(l => l.map(c => c.blocos.map(x => (x.tipo === 'p' ? x.trechos.map(t => t.texto).join('') : '')).join(' ')))];
    if (b.tipo === 'p' || b.tipo === 'titulo') return [b.tipo, b.trechos.map(t => t.texto).join('')];
    return [b.tipo];
  });
}

await test('giro dominante: 90 e 270 são reconhecidos; página sem giro não é alterada', () => {
  const r = referencia();
  assert.equal(giroDominante(r.itens), null, 'sem giro');
  assert.equal(giroDominante(girada(r, 90).itens), 90);
  assert.equal(giroDominante(girada(r, 270).itens), 270);
  assert.strictEqual(paraSentidoDeLeitura(r), r, 'página sem giro volta igual (mesmo objeto)');
});

await test('página girada 90 graus: mesmos blocos que a página na horizontal (título, texto e tabela)', async () => {
  const ref = await analisarPaginas([referencia()], ctx);
  const tela = await analisarPaginas([girada(referencia(), 90)], ctx);
  const a = ref.conteudo.forma === 'fluxo' ? resumo(ref.conteudo.blocos) : [];
  const b = tela.conteudo.forma === 'fluxo' ? resumo(tela.conteudo.blocos) : [];
  assert.deepEqual(b, a);
  assert.ok(b.some(x => Array.isArray(x) && x[0] === 'tabela'), 'a tabela é reconhecida na página girada');
});

await test('página girada 270 graus: mesmos blocos que a página na horizontal', async () => {
  const ref = await analisarPaginas([referencia()], ctx);
  const tela = await analisarPaginas([girada(referencia(), 270)], ctx);
  const a = ref.conteudo.forma === 'fluxo' ? resumo(ref.conteudo.blocos) : [];
  const b = tela.conteudo.forma === 'fluxo' ? resumo(tela.conteudo.blocos) : [];
  assert.deepEqual(b, a);
});

await test('página girada: a análise volta ao quadro de leitura (595 x 842, o da referência horizontal)', () => {
  const g = girada(referencia(), 90);
  assert.ok(Math.abs(g.largura - 842) < 0.01 && Math.abs(g.altura - 595) < 0.01, 'a tela tem 842 x 595');
  const n = paraSentidoDeLeitura(g);
  assert.ok(Math.abs(n.largura - 595) < 0.01 && Math.abs(n.altura - 842) < 0.01, `quadro ${n.largura} x ${n.altura}`);
});

console.log(`\nlia-rotacao: ${passed} ok, ${failed} falharam`);
if (failed > 0) process.exit(1);
