// tests/convert-correcoes-c.test.ts : correções da revisão Otto/Corvo (Fase C), Bento. Roda com: node tests/convert-correcoes-c.test.ts
// Cobre: (1) cancelar durante o commit não deixa arquivo órfão e a gravação aberta tarde é abortada;
// (2) "Tentar de novo" reenvia bytes válidos (o buffer do pedido não é destacado) e bytes vazios não viram "tipo não suportado";
// (8) o teto de 100 páginas de OCR no modo automático é antecipado pela pré-varredura da janela.
import assert from 'node:assert/strict';
import { ConvertError } from '../src/core/convert/erros.ts';
import { docVazio, PAGINA_A4 } from '../src/core/convert/modelo.ts';
import type { ArquivoGerado, Escritor, FonteDePaginas, Gravador, Leitor } from '../src/core/convert/contrato.ts';
import { criarNucleo } from '../src/core/convert/nucleo.ts';
import type { DepsWorker } from '../src/core/convert/nucleo.ts';
import { ClienteConversao } from '../src/core/convert/cliente.ts';
import type { WorkerLike } from '../src/core/convert/cliente.ts';
import { executarPedido } from '../src/core/convert/job.ts';
import { precisaDeOcr } from '../src/core/convert/ocr/detectar.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}
const codigoDe = (e: unknown) => (e instanceof ConvertError ? e.codigo : `outro: ${(e as Error)?.message}`);
async function falha(fn: () => unknown, codigo: string): Promise<unknown> {
  let erro: unknown = null;
  try { await fn(); } catch (e) { erro = e; }
  assert.ok(erro, `esperava ${codigo}, mas não falhou`);
  assert.equal(codigoDe(erro), codigo, 'código');
  return erro;
}
const atraso = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const enc = new TextEncoder(), dec = new TextDecoder();

const leitorTxt: Leitor = {
  formato: 'txt',
  reconhece: () => true,
  async ler(bytes, _o, ctx) {
    await ctx.ceder();
    const doc = docVazio('fluxo');
    doc.conteudo = { forma: 'fluxo', pagina: PAGINA_A4, blocos: [{ tipo: 'p', trechos: [{ texto: dec.decode(bytes) }] }] };
    return doc;
  },
};
const escritorPdf: Escritor = {
  formato: 'pdf',
  aceita: ['fluxo'],
  async escrever(_doc, _o, ctx, saida) {
    const arq = saida.arquivo(ctx.nomeBase + '.pdf', 'application/pdf');
    await arq.escrever(enc.encode('%PDF-1.4\n'));
    ctx.paginas(1);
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

/** Worker de teste: o núcleo de verdade do outro lado de um MessageChannel (transferências reais). */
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

/**
 * Gravador de teste com um "disco" (Set de nomes concluídos). `comitarMs` atrasa o concluir (o commit real demora);
 * `abrirMs` atrasa o abrir. Avisa quando o commit / a abertura começaram.
 */
function gravadorDeTeste(o: { comitarMs?: number; abrirMs?: number; falhaDescartar?: boolean; falhaAbrir?: boolean } = {}) {
  const disco = new Set<string>();
  const abortados: string[] = [];
  const descartados: string[] = [];
  let iniciouCommit!: () => void, iniciouAbrir!: () => void;
  const commitIniciado = new Promise<void>(r => { iniciouCommit = r; });
  const abrirIniciado = new Promise<void>(r => { iniciouAbrir = r; });
  let falhou = false;
  const gravador: Gravador = {
    async abrir(pedido) {
      iniciouAbrir();
      if (o.abrirMs) await atraso(o.abrirMs);
      if (o.falhaAbrir && !falhou) { falhou = true; throw new ConvertError('GRAVACAO'); }
      const nome = pedido.nome;
      return {
        async escrever() {},
        async concluir(): Promise<ArquivoGerado> {
          iniciouCommit();
          if (o.comitarMs) await atraso(o.comitarMs);
          disco.add(nome);
          return { caminho: '/memoria/' + nome, nome, tamanho: 1, mime: pedido.mime };
        },
        async abortar() { abortados.push(nome); },
      };
    },
    async descartar(lista) {
      if (o.falhaDescartar) throw new ConvertError('GRAVACAO');
      for (const a of lista) { disco.delete(a.nome); descartados.push(a.nome); }
    },
  };
  return { gravador, disco, abortados, descartados, commitIniciado, abrirIniciado };
}

const pedidoTxt = (nome: string, texto: string) => ({ entradas: [{ nome, bytes: enc.encode(texto) }], para: 'pdf' as const });
const ouvinte = () => ({ progresso() {}, sinal: new AbortController().signal });

// ───────── (1) cancelar durante o commit ─────────

await test('(1) cancelar durante o commit: o arquivo que termina de gravar é descartado antes de o cancelamento terminar', async () => {
  const g = gravadorDeTeste({ comitarMs: 300 });
  const deps = { criarCliente: () => new ClienteConversao({ criarWorker: () => workerEmMemoria(depsPadrao()), cancelarMs: 30 }), gravador: g.gravador, fontesDePaginas: async () => null };
  const ac = new AbortController();
  const p = executarPedido(pedidoTxt('nota.txt', 'texto'), { progresso() {}, sinal: ac.signal }, deps);
  p.catch(() => undefined);
  await g.commitIniciado;
  ac.abort();
  await falha(() => p, 'CANCELADO');
  // Sem a correção, o cancelamento termina em 30 ms e o commit (300 ms) ainda cai no disco depois: órfão.
  assert.equal(g.disco.size, 0, `arquivo órfão em Convertidos: ${[...g.disco].join(', ')}`);
  assert.deepEqual(g.descartados, ['nota.pdf'], 'o arquivo concluído foi descartado');
});

await test('(1) gravação aberta tarde (abrir lento) é abortada, mesmo que o cancelamento chegue antes de ela existir', async () => {
  const g = gravadorDeTeste({ abrirMs: 200 });
  const deps = { criarCliente: () => new ClienteConversao({ criarWorker: () => workerEmMemoria(depsPadrao()), cancelarMs: 30 }), gravador: g.gravador, fontesDePaginas: async () => null };
  const ac = new AbortController();
  const p = executarPedido(pedidoTxt('nota.txt', 'texto'), { progresso() {}, sinal: ac.signal }, deps);
  p.catch(() => undefined);
  await g.abrirIniciado;
  ac.abort();
  await falha(() => p, 'CANCELADO');
  await atraso(400);
  assert.ok(g.abortados.includes('nota.pdf'), `a gravação aberta tarde não foi abortada (abortados: ${g.abortados.join(', ') || 'nenhum'})`);
  assert.equal(g.disco.size, 0, 'nada ficou concluído');
});

await test('(1) falha ao descartar não diz "descartado": o erro é GRAVACAO, não CANCELADO', async () => {
  const g = gravadorDeTeste({ comitarMs: 50, falhaDescartar: true });
  const deps = { criarCliente: () => new ClienteConversao({ criarWorker: () => workerEmMemoria(depsPadrao()), cancelarMs: 30 }), gravador: g.gravador, fontesDePaginas: async () => null };
  const ac = new AbortController();
  const p = executarPedido(pedidoTxt('nota.txt', 'texto'), { progresso() {}, sinal: ac.signal }, deps);
  p.catch(() => undefined);
  await g.commitIniciado;
  ac.abort();
  await falha(() => p, 'GRAVACAO');
});

// ───────── (2) "Tentar de novo" ─────────

await test('(2) o mesmo pedido roda duas vezes: o buffer do chamador não é destacado pela transferência', async () => {
  const g = gravadorDeTeste();
  const deps = { criarCliente: () => new ClienteConversao({ criarWorker: () => workerEmMemoria(depsPadrao()) }), gravador: g.gravador, fontesDePaginas: async () => null };
  const pedido = pedidoTxt('nota.txt', 'texto de teste');
  await executarPedido(pedido, ouvinte(), deps);
  assert.equal(pedido.entradas[0].bytes!.length, enc.encode('texto de teste').length, 'bytes do pedido continuam válidos');
  const r = await executarPedido(pedido, ouvinte(), deps);
  assert.equal(r.arquivos.length, 1);
});

await test('(2) "Tentar de novo" depois de falha de gravação reenvia bytes válidos e converte', async () => {
  const g = gravadorDeTeste({ falhaAbrir: true });
  const deps = { criarCliente: () => new ClienteConversao({ criarWorker: () => workerEmMemoria(depsPadrao()) }), gravador: g.gravador, fontesDePaginas: async () => null };
  const pedido = pedidoTxt('nota.txt', 'conteúdo');
  await falha(() => executarPedido(pedido, ouvinte(), deps), 'GRAVACAO');
  const r = await executarPedido(pedido, ouvinte(), deps);
  assert.equal(r.arquivos[0].nome, 'nota.pdf');
});

await test('(2) bytes vazios (buffer já destacado) dão INVALIDO com frase própria, nunca "tipo não suportado"', async () => {
  const g = gravadorDeTeste();
  const deps = { criarCliente: () => new ClienteConversao({ criarWorker: () => workerEmMemoria(depsPadrao()) }), gravador: g.gravador, fontesDePaginas: async () => null };
  const destacado = new Uint8Array(16);
  structuredClone(destacado.buffer, { transfer: [destacado.buffer] });
  assert.equal(destacado.length, 0, 'buffer destacado (pré-condição)');
  const erro = await falha(() => executarPedido({ entradas: [{ nome: 'nota.txt', bytes: destacado }], para: 'pdf' }, ouvinte(), deps), 'INVALIDO');
  assert.ok(!/tipo de arquivo/i.test((erro as Error).message), `mensagem enganosa: ${(erro as Error).message}`);
});

// ───────── (8) teto de OCR no modo automático ─────────

/** PDF falso de 150 páginas escaneadas: sem texto e uma imagem cobrindo a página toda (como o extrator devolve). */
function pdfEscaneado(paginas: number, contagem: { extrair: number }): FonteDePaginas {
  return {
    formato: 'pdf',
    async abrir() {
      return {
        paginas,
        async extrair(indice) {
          contagem.extrair++;
          const img = `img${indice}`;
          return {
            crua: { indice, largura: 595, altura: 842, itens: [], tracos: [], imagens: [{ imagem: img, x: 0, y: 0, largura: 595, altura: 842 }] },
            imagens: [{ id: img, mime: 'image/png', bytes: new Uint8Array(8), largura: 595, altura: 842 }],
          };
        },
        async fechar() {},
      };
    },
  };
}

await test('(8) OCR automático: com 150 páginas escaneadas, o teto de 100 é recusado ANTES de reconhecer qualquer página', async () => {
  const contagem = { extrair: 0 };
  let reconhecidas = 0;
  const etapa = {
    precisa: (extraida: { crua: Parameters<typeof precisaDeOcr>[0] }, opcoes: { ocr?: string }) => (opcoes.ocr ?? 'auto') === 'auto' ? precisaDeOcr(extraida.crua, 'auto') : true,
    async reconhecer(_f: unknown, extraida: { crua: { indice: number } }) { reconhecidas++; return { crua: { ...extraida.crua, itens: [{ texto: 'x', x: 0, y: 0, largura: 1, altura: 1, tamanho: 10, fonte: 'f', negrito: false, italico: false, rotacao: 0, confianca: 90 }], imagens: [] }, imagens: [] }; },
    async encerrar() {},
  };
  const analisador = { async analisar() { return { forma: 'fluxo' as const, pagina: PAGINA_A4, blocos: [] }; } };
  const g = gravadorDeTeste();
  const deps = {
    criarCliente: () => new ClienteConversao({ criarWorker: () => workerEmMemoria(depsPadrao({ analisadorDe: async () => analisador })) }),
    gravador: g.gravador,
    fontesDePaginas: async (f: string) => (f === 'pdf' ? pdfEscaneado(150, contagem) : null),
    ocr: () => etapa as never,
  };
  const pdf = enc.encode('%PDF-1.4 ' + 'x'.repeat(50));
  await falha(() => executarPedido({ entradas: [{ nome: 'escaneado.pdf', bytes: pdf }], para: 'txt' }, ouvinte(), deps), 'PAGINAS_DEMAIS');
  assert.equal(reconhecidas, 0, `páginas reconhecidas antes do aviso: ${reconhecidas}`);
  assert.ok(contagem.extrair <= 101, `varredura passou do necessário: ${contagem.extrair} páginas extraídas`);
});

console.log(`\n${passed} ok, ${failed} falharam`);
process.exitCode = failed ? 1 : 0;
