// tests/convert-juntar.test.ts : "Juntar em um PDF" (Fase C, correção 3 da revisão Otto), Bento. Roda com: node tests/convert-juntar.test.ts
// Cada arquivo vira PDF num gravador SÓ DE MEMÓRIA (nada intermediário chega a Convertidos); depois o worker junta
// com @cantoo/pdf-lib (compor/juntar.ts) na ordem escolhida e grava um arquivo só. Cada entrada de teste gera uma
// página com largura = texto + 100 pt, então a ordem das páginas no PDF final prova a ordem dos arquivos.
import assert from 'node:assert/strict';
import './convert-node.ts';   // ganchos do node (UPNG, pdf.js): antes do pdf-lib
import { PDFDocument } from '@cantoo/pdf-lib';
import { ConvertError } from '../src/core/convert/erros.ts';
import { docVazio, PAGINA_A4 } from '../src/core/convert/modelo.ts';
import type { ArquivoGerado, Escritor, Gravador, Leitor } from '../src/core/convert/contrato.ts';
import { criarNucleo } from '../src/core/convert/nucleo.ts';
import type { DepsWorker } from '../src/core/convert/nucleo.ts';
import { ClienteConversao } from '../src/core/convert/cliente.ts';
import type { WorkerLike } from '../src/core/convert/cliente.ts';
import { executarPedido } from '../src/core/convert/job.ts';
import { juntarPdfs } from '../src/core/convert/compor/juntar.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}
const codigoDe = (e: unknown) => (e instanceof ConvertError ? e.codigo : `outro: ${(e as Error)?.message}`);
async function falha(fn: () => unknown, codigo: string): Promise<void> {
  let erro: unknown = null;
  try { await fn(); } catch (e) { erro = e; }
  assert.ok(erro, `esperava ${codigo}, mas não falhou`);
  assert.equal(codigoDe(erro), codigo, 'código');
}
const atraso = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const enc = new TextEncoder(), dec = new TextDecoder();

const leitorTxt: Leitor = {
  formato: 'txt',
  reconhece: () => true,
  async ler(bytes, _o, ctx) {
    await ctx.ceder();
    const texto = dec.decode(bytes);
    if (texto === 'ruim') throw new ConvertError('INVALIDO');
    const doc = docVazio('fluxo');
    doc.conteudo = { forma: 'fluxo', pagina: PAGINA_A4, blocos: [{ tipo: 'p', trechos: [{ texto }] }] };
    return doc;
  },
};
/** Escritor PDF de verdade (pdf-lib): uma página com largura = texto + 100. */
const escritorPdf: Escritor = {
  formato: 'pdf',
  aceita: ['fluxo'],
  async escrever(doc, _o, ctx, saida) {
    const texto = doc.conteudo.forma === 'fluxo' ? doc.conteudo.blocos[0].trechos[0].texto : '';
    const pdf = await PDFDocument.create({ updateMetadata: false });
    pdf.addPage([texto.length + 100, 100]);
    const bytes = await pdf.save();
    ctx.paginas(1);
    ctx.gravando?.();
    const arq = saida.arquivo(ctx.nomeBase + '.pdf', 'application/pdf');
    await arq.escrever(bytes);
    await arq.fechar();
  },
};

function depsPadrao(sobre: Partial<DepsWorker> = {}): DepsWorker {
  return {
    leitorDe: async f => { if (f !== 'txt') throw new ConvertError('NAO_SUPORTADO'); return leitorTxt; },
    escritorDe: async f => { if (f !== 'pdf') throw new ConvertError('NAO_SUPORTADO'); return escritorPdf; },
    lerFonte: async () => new Uint8Array(0),
    ...sobre,
  };
}

function workerEmMemoria(deps: DepsWorker): WorkerLike {
  const canal = new MessageChannel();
  const nucleo = criarNucleo({ enviar: (m, t) => canal.port2.postMessage(m, t ?? []) }, deps);
  canal.port2.onmessage = (e: MessageEvent) => nucleo.receber(e.data);
  const w: WorkerLike = {
    onmessage: null, onerror: null,
    postMessage(m: unknown, t?: Transferable[]) { canal.port1.postMessage(m, t ?? []); },
    terminate() { canal.port1.close(); canal.port2.close(); },
  };
  canal.port1.onmessage = (e: MessageEvent) => w.onmessage?.({ data: e.data });
  canal.port1.unref(); canal.port2.unref();
  return w;
}

/** Gravador de teste: guarda o que foi CONCLUÍDO (o que chegaria a Convertidos ou à lista de PDFs). */
function gravadorDeTeste() {
  const concluidos: { nome: string; bytes: Uint8Array }[] = [];
  const abertos: string[] = [];
  const gravador: Gravador = {
    async abrir(pedido) {
      abertos.push(pedido.nome);
      const partes: Uint8Array[] = [];
      return {
        async escrever(p) { partes.push(p.slice(0)); },
        async concluir(): Promise<ArquivoGerado> {
          const tam = partes.reduce((s, p) => s + p.length, 0);
          const bytes = new Uint8Array(tam);
          let o = 0; for (const p of partes) { bytes.set(p, o); o += p.length; }
          concluidos.push({ nome: pedido.nome, bytes });
          return { caminho: '/memoria/' + pedido.nome, nome: pedido.nome, tamanho: tam, mime: pedido.mime };
        },
        async abortar() {},
      };
    },
    async descartar(lista) { for (const a of lista) { const i = concluidos.findIndex(c => c.nome === a.nome); if (i >= 0) concluidos.splice(i, 1); } },
  };
  return { gravador, concluidos, abertos };
}

const ouvinte = (fracoes: number[] = []) => ({ progresso: (p: { fracao: number }) => fracoes.push(p.fracao), sinal: new AbortController().signal });
const larguras = async (bytes: Uint8Array) => (await PDFDocument.load(bytes, { updateMetadata: false })).getPages().map(p => p.getWidth());

// ───────── juntar: ordem, um arquivo só, progresso ─────────

await test('juntar: três arquivos viram um PDF só, com as páginas na ordem escolhida', async () => {
  const g = gravadorDeTeste();
  const deps = { criarCliente: () => new ClienteConversao({ criarWorker: () => workerEmMemoria(depsPadrao()) }), gravador: g.gravador, fontesDePaginas: async () => null };
  const a = { nome: 'a.txt', bytes: enc.encode('x'.repeat(10)) };
  const b = { nome: 'b.txt', bytes: enc.encode('x'.repeat(30)) };
  const c = { nome: 'c.txt', bytes: enc.encode('x'.repeat(50)) };
  const fracoes: number[] = [];
  const r = await executarPedido({ entradas: [a, b, c], para: 'pdf', juntar: true }, ouvinte(fracoes), deps);
  assert.equal(r.arquivos.length, 1, 'um arquivo só');
  assert.equal(r.arquivos[0].nome, 'Arquivos juntados.pdf');
  assert.deepEqual(await larguras(g.concluidos[0].bytes), [110, 130, 150], 'ordem a, b, c');
  assert.equal(r.paginas, 3);
  // nada intermediário foi aberto no gravador real: só o arquivo final
  assert.deepEqual(g.abertos, ['Arquivos juntados.pdf'], 'só o arquivo final chega ao gravador');
  for (let i = 1; i < fracoes.length; i++) assert.ok(fracoes[i] >= fracoes[i - 1], 'progresso sem recuo');
  assert.equal(fracoes[fracoes.length - 1], 1);
});

await test('juntar: a ordem dada pelo usuário é a ordem das páginas (c, a, b)', async () => {
  const g = gravadorDeTeste();
  const deps = { criarCliente: () => new ClienteConversao({ criarWorker: () => workerEmMemoria(depsPadrao()) }), gravador: g.gravador, fontesDePaginas: async () => null };
  const a = { nome: 'a.txt', bytes: enc.encode('x'.repeat(10)) };
  const b = { nome: 'b.txt', bytes: enc.encode('x'.repeat(30)) };
  const c = { nome: 'c.txt', bytes: enc.encode('x'.repeat(50)) };
  await executarPedido({ entradas: [c, a, b], para: 'pdf', juntar: true }, ouvinte(), deps);
  assert.deepEqual(await larguras(g.concluidos[0].bytes), [150, 110, 130]);
});

await test('juntar: um arquivo que falha faz a conversão inteira falhar, sem arquivo final', async () => {
  const g = gravadorDeTeste();
  const deps = { criarCliente: () => new ClienteConversao({ criarWorker: () => workerEmMemoria(depsPadrao()) }), gravador: g.gravador, fontesDePaginas: async () => null };
  await falha(() => executarPedido({ entradas: [{ nome: 'a.txt', bytes: enc.encode('ok') }, { nome: 'b.txt', bytes: enc.encode('ruim') }], para: 'pdf', juntar: true }, ouvinte(), deps), 'INVALIDO');
  assert.equal(g.concluidos.length, 0, 'nada foi concluído');
  assert.equal(g.abertos.length, 0, 'nada foi aberto em Convertidos');
});

await test('juntar: cancelar no meio da fila não deixa nenhum arquivo concluído', async () => {
  const g = gravadorDeTeste();
  const lento = { ...leitorTxt, async ler(b: Uint8Array, o: unknown, ctx: { ceder(): Promise<void> }) { if (dec.decode(b) === 'lento') for (let k = 0; k < 1e6; k++) await ctx.ceder(); return leitorTxt.ler(b, o as never, ctx as never); } };
  const deps = {
    criarCliente: () => new ClienteConversao({ criarWorker: () => workerEmMemoria(depsPadrao({ leitorDe: async () => lento as Leitor })), cancelarMs: 30 }),
    gravador: g.gravador, fontesDePaginas: async () => null,
  };
  const ac = new AbortController();
  const p = executarPedido({ entradas: [{ nome: 'a.txt', bytes: enc.encode('ok') }, { nome: 'b.txt', bytes: enc.encode('lento') }], para: 'pdf', juntar: true }, { progresso() {}, sinal: ac.signal }, deps);
  p.catch(() => undefined);
  setTimeout(() => ac.abort(), 60);
  await falha(() => p, 'CANCELADO');
  await atraso(100);
  assert.equal(g.concluidos.length, 0, 'nenhum arquivo concluído após cancelar');
});

// ───────── juntarPdfs (compor/juntar.ts): tetos e cancelamento ─────────

const ctxFalso = (cancelar?: () => boolean) => ({
  conferir() { if (cancelar?.()) throw new ConvertError('CANCELADO'); },
  async ceder() {},
  progresso() {},
});
async function pdfDeLargura(l: number): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  d.addPage([l, 100]);
  return d.save();
}

await test('juntarPdfs: junta na ordem e conta as páginas', async () => {
  const partes = [await pdfDeLargura(200), await pdfDeLargura(300)];
  const r = await juntarPdfs(partes, ctxFalso());
  assert.equal(r.paginas, 2);
  assert.deepEqual(await larguras(r.bytes), [200, 300]);
});

await test('juntarPdfs: teto de bytes das partes dá GRANDE_DEMAIS antes de juntar', async () => {
  const partes = [await pdfDeLargura(200), await pdfDeLargura(300)];
  await falha(() => juntarPdfs(partes, ctxFalso(), { tetoBytes: 10 }), 'GRANDE_DEMAIS');
});

await test('juntarPdfs: teto de páginas dá PAGINAS_DEMAIS', async () => {
  const partes = [await pdfDeLargura(200), await pdfDeLargura(300)];
  await falha(() => juntarPdfs(partes, ctxFalso(), { tetoPaginas: 1 }), 'PAGINAS_DEMAIS');
});

await test('juntarPdfs: cancelamento devolve CANCELADO', async () => {
  const partes = [await pdfDeLargura(200), await pdfDeLargura(300)];
  await falha(() => juntarPdfs(partes, ctxFalso(() => true)), 'CANCELADO');
});

await test('juntarPdfs: parte que não é PDF dá INVALIDO com frase nossa (sem texto da biblioteca)', async () => {
  await falha(() => juntarPdfs([enc.encode('isto não é um pdf')], ctxFalso()), 'INVALIDO');
});

console.log(`\n${passed} ok, ${failed} falharam`);
process.exitCode = failed ? 1 : 0;
