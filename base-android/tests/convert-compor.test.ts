// tests/convert-compor.test.ts : motor de paginação (C07, Bento). Roda com: node tests/convert-compor.test.ts
// Gera PDFs com o escritor 'pdf' (compor/) e os RELÊ com o pdf.js: texto na ordem, quebra dentro da margem, tabela
// que atravessa páginas (cabeçalho repetido), imagem, acentos, Carlito com subconjunto, links, fixo com rotação,
// cabeçalho/rodapé, formatosDeSaida derivada do registro, etapa 'Gravando' e 200 páginas dentro do tempo.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { registerHooks } from 'node:module';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { Bloco, DocModel, PaginaFixa, Saida, Celula } from '../src/core/convert/contrato.ts';
import { medir, dentroDoLimite, explica } from './tempo.ts';
// No node, o build ES do pdf-lib importa o default do @pdf-lib/upng (CJS) e embedPng quebra: apontamos para o build ES
// (o mesmo ajuste do tests/form.test.ts). No app, o Vite faz a interop.
const UPNG_ES = new URL('../node_modules/@pdf-lib/upng/UPNG.js', import.meta.url).href;
registerHooks({ resolve: (spec: string, ctx: unknown, next: (s: string, c: unknown) => unknown) => next(spec === '@pdf-lib/upng' ? UPNG_ES : spec, ctx) });
const { PDFDict, PDFDocument, PDFName, PDFArray } = await import('@cantoo/pdf-lib');
const { escritor } = await import('../src/core/convert/compor/pdf.ts');
const { criarCtx } = await import('../src/core/convert/ctx.ts');
const { docVazio, PAGINA_A4 } = await import('../src/core/convert/modelo.ts');
const { ESCRITORES } = await import('../src/core/convert/registro.ts');
const { formatosDeSaida } = await import('../src/core/convert/formatos.ts');

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

// ───────── ajudantes ─────────
const FONTES_DIR = new URL('../public/fonts/', import.meta.url);
const lerFonte = async (nome: string) => new Uint8Array(await readFile(new URL(nome, FONTES_DIR)));

function crc32(b: Uint8Array): number {
  let c = ~0;
  for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; }
  return ~c >>> 0;
}
/** PNG 8x6 RGB válido (listras), montado aqui: nada baixado. */
function pngDeTeste(): Uint8Array {
  const w = 8, h = 6;
  const raw = new Uint8Array((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = x * 30; raw[o + 1] = y * 40; raw[o + 2] = 128; }
  const chunk = (tipo: string, dados: Uint8Array) => {
    const out = new Uint8Array(12 + dados.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, dados.length);
    for (let i = 0; i < 4; i++) out[4 + i] = tipo.charCodeAt(i);
    out.set(dados, 8);
    dv.setUint32(8 + dados.length, crc32(out.subarray(4, 8 + dados.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 2;
  const partes = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', new Uint8Array(deflateSync(raw))), chunk('IEND', new Uint8Array(0))];
  const tam = partes.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(tam); let o = 0;
  for (const p of partes) { out.set(p, o); o += p.length; }
  return out;
}

interface Saidas { bytes: Uint8Array; ctx: ReturnType<typeof criarCtx>; avisos: string[]; gravandoChamadas: number }
async function escrever(doc: DocModel, nome = 'teste', ctxExtra: { lerFonte?: (n: string) => Promise<Uint8Array> } = {}): Promise<Saidas> {
  const pedacos: Uint8Array[] = [];
  let gravando = 0;
  const ctx = criarCtx({
    nomeBase: nome,
    conferir: () => undefined,
    ceder: async () => undefined,
    progresso: () => undefined,
    imagens: doc.imagens,
    lerFonte: ctxExtra.lerFonte ?? lerFonte,
  });
  const orig = ctx.gravando;
  ctx.gravando = () => { gravando++; orig?.call(ctx); };
  const saida: Saida = { arquivo: () => ({ escrever: async (p) => { pedacos.push(p.slice()); }, fechar: async () => undefined }) };
  await escritor.escrever(doc, {}, ctx, saida);
  let tam = 0; for (const p of pedacos) tam += p.length;
  const bytes = new Uint8Array(tam); let o = 0;
  for (const p of pedacos) { bytes.set(p, o); o += p.length; }
  return { bytes, ctx, avisos: ctx.avisosDoTrabalho().map(a => a.codigo), gravandoChamadas: gravando };
}

async function relerPaginas(bytes: Uint8Array) {
  const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const paginas: { largura: number; altura: number; itens: { str: string; x: number; y: number; w: number; t: number[] }[]; texto: string; op: number[] }[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const itens = tc.items.filter((i: any) => typeof i.str === 'string' && i.str.length > 0).map((i: any) => ({ str: i.str, x: i.transform[4], y: i.transform[5], w: i.width, t: i.transform }));
    const ops = await page.getOperatorList();
    paginas.push({ largura: vp.width, altura: vp.height, itens, texto: itens.map(i => i.str).join(''), op: ops.fnArray });
  }
  return { paginas, numPages: pdf.numPages };
}

const par = (texto: string, extra: Partial<Extract<Bloco, { tipo: 'p' }>> = {}): Bloco => ({ tipo: 'p', trechos: [{ texto }], ...extra });
const titulo = (texto: string, nivel: 1 | 2 | 3 = 1): Bloco => ({ tipo: 'titulo', nivel, trechos: [{ texto }] });
const LOREM = 'Esta é uma frase de teste com acentuação correta: ação, coração, órgão, vinícius, São Paulo e programação. ';

// ───────── testes ─────────
await test('registro: o escritor pdf está registrado e formatosDeSaida deriva dele', async () => {
  assert.ok(ESCRITORES.pdf, 'pdf registrado');
  const antes = formatosDeSaida('pdf');
  assert.ok(!antes.includes('pdf'));
  const cópia = ESCRITORES.docx;
  ESCRITORES.odt = async () => ({ formato: 'odt', aceita: ['fluxo'], escrever: async () => undefined } as never);
  try {
    assert.ok(formatosDeSaida('txt').includes('odt'), 'escritor fluxo entra para entrada de forma fluxo');
    assert.ok(!formatosDeSaida('xlsx').includes('odt'), 'escritor só de fluxo não entra para planilha');
    assert.ok(formatosDeSaida('xlsx').includes('pdf'));
    assert.ok(formatosDeSaida('pdf').includes('odt'));
    assert.deepEqual(formatosDeSaida('nada-disso' as never), []);
  } finally {
    delete ESCRITORES.odt;
    if (cópia) ESCRITORES.docx = cópia;
  }
});

await test('fluxo: texto na ordem, quebra dentro da margem, acentos, página A4', async () => {
  const doc = docVazio('fluxo');
  doc.meta.titulo = 'Relatório de ação';
  doc.conteudo = { forma: 'fluxo', pagina: PAGINA_A4, blocos: [
    titulo('Relatório de ação'),
    par('PRIMEIRO parágrafo, com acentos: ação, São Paulo, é, ç, ã, õ, “aspas”, R$ 1.234,56.'),
    par(LOREM.repeat(12)),
    par('ÚLTIMO parágrafo final.'),
  ] };
  const { bytes, avisos } = await escrever(doc);
  assert.equal(new TextDecoder('latin1').decode(bytes.subarray(0, 5)), '%PDF-');
  const { paginas } = await relerPaginas(bytes);
  assert.equal(paginas.length, 1, 'cabe em uma página');
  const p = paginas[0];
  assert.ok(Math.abs(p.largura - 595.28) < 1 && Math.abs(p.altura - 841.89) < 1, `A4 (${p.largura}x${p.altura})`);
  const t = p.texto;
  assert.ok(t.indexOf('Relatório') < t.indexOf('PRIMEIRO'), 'título antes do parágrafo');
  assert.ok(t.indexOf('PRIMEIRO') < t.indexOf('ÚLTIMO'), 'ordem do fluxo');
  assert.ok(t.includes('ação') && t.includes('São Paulo') && t.includes('“aspas”') && t.includes('R$'), 'acentos e símbolos WinAnsi');
  const esq = 70.87, dir = p.largura - 70.87;
  for (const it of p.itens) {
    assert.ok(it.x >= esq - 1.5, `dentro da margem esquerda: "${it.str}" x=${it.x}`);
    assert.ok(it.x + it.w <= dir + 1.5, `dentro da margem direita: "${it.str}" fim=${it.x + it.w}`);
  }
  const linhasDoLorem = new Set(p.itens.filter(i => i.str.includes('frase')).map(i => Math.round(i.y)));
  assert.ok(linhasDoLorem.size >= 1 && p.itens.filter(i => i.str.includes('frase')).length > 0, 'parágrafo longo desenhado');
  assert.ok(!avisos.includes('FONTE_TROCADA'), 'sem fonte trocada no texto comum');
});

await test('tabela que atravessa páginas, com cabeçalho repetido, e lista e imagem', async () => {
  const doc = docVazio('fluxo');
  const linhas: Celula[][] = [];
  linhas.push([{ blocos: [par('Cabeçalho A')] }, { blocos: [par('Cabeçalho B')] }]);
  for (let i = 1; i <= 90; i++) linhas.push([{ blocos: [par(`LINHA-${String(i).padStart(4, '0')}`)] }, { blocos: [par(`valor ${i} com texto um pouco mais longo para quebrar`)] }]);
  const png = pngDeTeste();
  const ctx = criarCtx({ nomeBase: 'x', conferir: () => undefined, ceder: async () => undefined, progresso: () => undefined, imagens: doc.imagens, lerFonte });
  const img = await ctx.imagem(png, 'teste.png');
  doc.conteudo = { forma: 'fluxo', pagina: PAGINA_A4, blocos: [
    titulo('Tabela longa'),
    { tipo: 'tabela', larguras: [150, 300], linhas, cabecalho: 1 },
    par('Depois da tabela.'),
    { tipo: 'lista', ordenada: true, itens: [
      { nivel: 0, blocos: [par('item um')] }, { nivel: 1, blocos: [par('subitem')] }, { nivel: 0, blocos: [par('item dois')] },
    ] },
    { tipo: 'imagem', imagem: img.id, largura: 120, altura: 90, alt: 'listras' },
  ] };
  const { bytes } = await escrever(doc);
  const { paginas, numPages } = await relerPaginas(bytes);
  assert.ok(numPages >= 3, `atravessa páginas (${numPages})`);
  assert.ok(paginas[0].texto.includes('LINHA-0001'), 'primeira linha na 1ª página');
  const comLinhas = paginas.filter(p => p.texto.includes('LINHA-'));
  assert.ok(comLinhas.length >= 2, 'linhas da tabela em mais de uma página');
  assert.ok(comLinhas.every(p => p.texto.includes('Cabeçalho A')), 'cabeçalho repetido em cada página da tabela');
  const ultima = paginas[numPages - 1];
  assert.ok(ultima.itens.every(i => i.x + i.w <= ultima.largura - 70.87 + 1.5), 'tabela dentro da margem');
  const OPS = pdfjs.OPS as Record<string, number>;
  assert.ok(paginas.some(p => p.op.includes(OPS.paintImageXObject)), 'imagem desenhada');
  assert.ok(paginas.some(p => p.texto.includes('subitem') && p.texto.includes('item dois')), 'lista desenhada');
});

await test('fontes: Carlito com subconjunto para Calibri e para texto fora do WinAnsi; padrão para o resto', async () => {
  const doc = docVazio('fluxo');
  doc.conteudo = { forma: 'fluxo', pagina: PAGINA_A4, blocos: [
    par('Texto em padrão Helvetica.'),
    { tipo: 'p', trechos: [{ texto: 'Texto em Calibri com acentos é ótimo.', fonte: 'Calibri' }] },
    par('Vietnamita: Tiếng Việt, grego: αβγ.'),
  ] };
  const { bytes, avisos } = await escrever(doc);
  const pdf = await PDFDocument.load(bytes);
  const nomes: string[] = [];
  for (const [, obj] of pdf.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict && obj.get(PDFName.of('Type'))?.toString() === '/Font') nomes.push(String(obj.get(PDFName.of('BaseFont'))));
  }
  assert.ok(nomes.some(n => /Helvetica/.test(n)), `padrão Helvetica (${nomes.join(', ')})`);
  assert.ok(nomes.some(n => /Carlito/.test(n)), `Carlito embutida (${nomes.join(', ')})`);
  assert.ok(bytes.length < 400_000, `PDF pequeno com subconjunto (${bytes.length} bytes)`);
  const { paginas } = await relerPaginas(bytes);
  assert.ok(paginas[0].texto.includes('Tiếng Việt') && paginas[0].texto.includes('ótimo'), 'acentos e vietnamita na saída');
  assert.ok(!avisos.includes('FONTE_TROCADA'));
});

await test('fonte que não carrega: cai na padrão, avisa FONTE_TROCADA e ainda gera o PDF', async () => {
  const doc = docVazio('fluxo');
  doc.conteudo = { forma: 'fluxo', pagina: PAGINA_A4, blocos: [{ tipo: 'p', trechos: [{ texto: 'Calibri sem fonte.', fonte: 'Calibri' }] }, par('Vietnã: ệ')] };
  const { bytes, avisos } = await escrever(doc, 'sem-fonte', { lerFonte: async () => { throw new Error('sem arquivo'); } });
  const { paginas } = await relerPaginas(bytes);
  assert.ok(paginas[0].texto.includes('Calibri sem fonte'), 'texto saiu');
  assert.ok(avisos.includes('FONTE_TROCADA'), 'aviso de fonte trocada');
});

await test('links: só http, https e mailto viram anotação', async () => {
  const doc = docVazio('fluxo');
  doc.conteudo = { forma: 'fluxo', pagina: PAGINA_A4, blocos: [
    { tipo: 'p', trechos: [{ texto: 'seguro', link: 'https://exemplo.com/a' }, { texto: ' e ' }, { texto: 'ruim', link: 'javascript:alert(1)' }] },
  ] };
  const { bytes } = await escrever(doc);
  const pdf = await PDFDocument.load(bytes);
  const page = pdf.getPage(0);
  const annots = page.node.lookup(PDFName.of('Annots'), PDFArray);
  assert.ok(annots && annots.size() === 1, `uma anotação (${annots?.size()})`);
  const uri = String(pdf.context.lookup(annots!.get(0)));
  assert.ok(uri.includes('Link'), 'anotação de link');
});

await test('cabeçalho e rodapé aparecem em todas as páginas e não entram no texto do corpo', async () => {
  const doc = docVazio('fluxo');
  const blocos: Bloco[] = [{ tipo: 'p', trechos: [{ texto: 'CABECALHO-DO-DOC' }], papel: 'cabecalho' }, { tipo: 'p', trechos: [{ texto: 'RODAPE-DO-DOC' }], papel: 'rodape' }];
  for (let i = 0; i < 120; i++) blocos.push(par(`Corpo ${i}. ` + LOREM.repeat(2)));
  doc.conteudo = { forma: 'fluxo', pagina: PAGINA_A4, blocos };
  const { bytes } = await escrever(doc);
  const { paginas, numPages } = await relerPaginas(bytes);
  assert.ok(numPages >= 3, `várias páginas (${numPages})`);
  for (const p of paginas) {
    assert.ok(p.texto.includes('CABECALHO-DO-DOC') && p.texto.includes('RODAPE-DO-DOC'), 'marginal em cada página');
  }
});

await test('fixo: página com fundo, imagem e caixa girada (sentido horário)', async () => {
  const doc = docVazio('fixo');
  const png = pngDeTeste();
  const ctx = criarCtx({ nomeBase: 'x', conferir: () => undefined, ceder: async () => undefined, progresso: () => undefined, imagens: doc.imagens, lerFonte });
  const img = await ctx.imagem(png, 'f.png');
  const paginas: PaginaFixa[] = [
    { pagina: { largura: 400, altura: 300 }, fundo: img.id, caixas: [], imagens: [{ imagem: img.id, x: 10, y: 10, largura: 80, altura: 60 }] },
    { pagina: { largura: 300, altura: 400 }, caixas: [{ x: 50, y: 50, largura: 200, altura: 120, rotacao: 90, linhas: [[{ texto: 'Texto girado' }], [{ texto: 'segunda linha' }]] }], imagens: [] },
  ];
  doc.conteudo = { forma: 'fixo', paginas };
  doc.imagens.set(img.id, img);
  const { bytes } = await escrever(doc);
  const { paginas: lidas, numPages } = await relerPaginas(bytes);
  assert.equal(numPages, 2);
  assert.ok(Math.abs(lidas[0].largura - 400) < 1 && Math.abs(lidas[1].altura - 400) < 1, 'tamanhos das páginas');
  const girado = lidas[1].itens.find(i => i.str.includes('Texto'));
  assert.ok(girado, 'texto da caixa');
  assert.ok(Math.abs(girado!.t[1]) > 0.5, 'texto girado (matriz com seno)');
});

await test('imagem maior que a página é reduzida (aviso IMAGEM_REDUZIDA) e continua no PDF', async () => {
  const doc = docVazio('fluxo');
  const ctx = criarCtx({ nomeBase: 'x', conferir: () => undefined, ceder: async () => undefined, progresso: () => undefined, imagens: doc.imagens, lerFonte });
  const img = await ctx.imagem(pngDeTeste(), 'g.png');
  doc.conteudo = { forma: 'fluxo', pagina: PAGINA_A4, blocos: [{ tipo: 'imagem', imagem: img.id, largura: 2000, altura: 3000 }] };
  doc.imagens.set(img.id, img);
  const { bytes, avisos } = await escrever(doc);
  assert.ok(avisos.includes('IMAGEM_REDUZIDA'));
  const { paginas } = await relerPaginas(bytes);
  assert.ok(paginas.some(p => p.op.includes((pdfjs.OPS as Record<string, number>).paintImageXObject)));
});

await test('etapa Gravando: o escritor sinaliza uma vez; páginas informadas ao contexto', async () => {
  const doc = docVazio('fluxo');
  doc.conteudo = { forma: 'fluxo', pagina: PAGINA_A4, blocos: [par('uma página')] };
  const { ctx, gravandoChamadas } = await escrever(doc);
  assert.equal(gravandoChamadas, 1);
  assert.equal(ctx.paginasDoTrabalho(), 1);
});

await test('200 páginas: gera dentro do tempo (tests/tempo.ts)', async () => {
  const doc = docVazio('fluxo');
  const blocos: Bloco[] = [];
  const linhasTab: Celula[][] = [[{ blocos: [par('Coluna')] }, { blocos: [par('Valor')] }]];
  for (let i = 0; i < 40; i++) linhasTab.push([{ blocos: [par(`item ${i}`)] }, { blocos: [par(LOREM.repeat(2))] }]);
  for (let k = 0; k < 40; k++) {
    blocos.push(titulo(`Capítulo ${k + 1}`, 2));
    blocos.push(par(LOREM.repeat(10)));
    blocos.push({ tipo: 'lista', ordenada: false, itens: [{ nivel: 0, blocos: [par(LOREM)] }, { nivel: 0, blocos: [par(LOREM)] }] });
    blocos.push({ tipo: 'tabela', larguras: [200, 300], linhas: linhasTab, cabecalho: 1 });
  }
  doc.conteudo = { forma: 'fluxo', pagina: PAGINA_A4, blocos };
  let r: Saidas | undefined;
  const m = await medir(async () => { r = await escrever(doc); });
  const { paginas } = await relerPaginas(r!.bytes);
  assert.ok(paginas.length >= 200, `pelo menos 200 páginas (${paginas.length})`);
  for (const [i, p] of paginas.entries()) {
    for (const it of p.itens) assert.ok(it.x + it.w <= p.largura - 70.87 + 2 && it.x >= 70.87 - 2, `pág. ${i + 1} dentro da margem: "${it.str.slice(0, 30)}"`);
  }
  console.log(`    (${paginas.length} páginas: ${explica(m, 6000)})`);
  assert.ok(dentroDoLimite(m, 6000), explica(m, 6000));
});

console.log(`\n${passed} ok, ${failed} falhas`);
process.exit(failed ? 1 : 0);
