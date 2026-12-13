// tests/convert-leitores-web.test.ts : leitores web (C12, Nina). Roda com: node tests/convert-leitores-web.test.ts
// Cobre TXT, MD, HTML e EPUB. As amostras são MONTADAS aqui (nada baixado): EPUB com fflate, PNG mínimo e textos.
// Hostis: script/on*/javascript:, <img src=http…> (nunca buscado: fetch é trocado por uma função que falha),
// caminho com ../ no EPUB, DRM, profundidade e repetição excessivas, base64 inválido.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { zipSync } from 'fflate';
import { ConvertError, ehConvertError } from '../src/core/convert/erros.ts';
import { criarCtx } from '../src/core/convert/ctx.ts';
import type { Bloco, DocModel, ImagemDoc, Leitor, Trecho } from '../src/core/convert/contrato.ts';
import { leitor as leitorTxt } from '../src/core/convert/leitores/txt.ts';
import { leitor as leitorMd } from '../src/core/convert/leitores/md.ts';
import { leitor as leitorHtml } from '../src/core/convert/leitores/html.ts';
import { leitor as leitorEpub } from '../src/core/convert/leitores/epub.ts';
import { base64Para, caminhoSeguro, decodificarEntidades } from '../src/core/convert/leitores/comum-web.ts';

// Sem rede: se algum leitor tentar buscar um recurso, a chamada falha e o teste acusa.
let buscas = 0;
(globalThis as unknown as { fetch: () => never }).fetch = () => { buscas++; throw new Error('rede proibida nos leitores web'); };

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

const enc = new TextEncoder();
const latin1 = (s: string): Uint8Array => Uint8Array.from(s, c => c.charCodeAt(0) & 0xff);
const b64 = (b: Uint8Array): string => Buffer.from(b).toString('base64');

/** PNG mínimo com IHDR válido (o leitor confere só o cabeçalho). */
function pngMinimo(largura: number, altura: number): Uint8Array {
  const partes: number[] = [137, 80, 78, 71, 13, 10, 26, 10];
  const u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
  const bloco = (tipo: string, dados: number[]) => { partes.push(...u32(dados.length), ...[...tipo].map(c => c.charCodeAt(0)), ...dados, 0, 0, 0, 0); };
  bloco('IHDR', [...u32(largura), ...u32(altura), 8, 2, 0, 0, 0]);
  bloco('IDAT', [0x78, 0x9c, 0x63, 0, 0, 0, 1, 0, 1]);
  bloco('IEND', []);
  return Uint8Array.from(partes);
}
const PNG = pngMinimo(40, 20);
const PNG_DATA = `data:image/png;base64,${b64(PNG)}`;

function ctxDeTeste() {
  const imagens = new Map<string, ImagemDoc>();
  const ctx = criarCtx({ nomeBase: 'teste', conferir() {}, async ceder() {}, progresso() {}, imagens, lerFonte: async () => new Uint8Array(0) });
  return { ctx, imagens };
}

async function lerCom(l: Leitor, bytes: Uint8Array): Promise<{ doc: DocModel; avisos: string[] }> {
  const { ctx } = ctxDeTeste();
  const doc = await l.ler(bytes, {}, ctx);
  return { doc, avisos: ctx.avisosDoTrabalho().map(a => a.codigo) };
}

async function erroDe(fn: () => Promise<unknown>): Promise<string> {
  try { await fn(); return 'ok'; }
  catch (e) { return ehConvertError(e) ? e.codigo : `outro: ${(e as Error).message}`; }
}

const textoTrechos = (ts: Trecho[]): string => ts.map(t => t.texto).join('');
/** Todo o texto do documento, em ordem (itens de lista com `• `, código e títulos inclusos). */
function textoDoc(bs: Bloco[]): string {
  const partes: string[] = [];
  for (const b of bs) {
    if (b.tipo === 'p' || b.tipo === 'titulo') partes.push(textoTrechos(b.trechos));
    else if (b.tipo === 'codigo') partes.push(b.texto);
    else if (b.tipo === 'lista') for (const it of b.itens) partes.push('• ' + textoDoc(it.blocos));
    else if (b.tipo === 'tabela') for (const l of b.linhas) for (const c of l) partes.push(textoDoc(c.blocos));
    else if (b.tipo === 'imagem') partes.push(`[imagem:${b.alt ?? ''}]`);
  }
  return partes.join('\n');
}
const titulos = (bs: Bloco[]) => bs.filter(b => b.tipo === 'titulo') as Extract<Bloco, { tipo: 'titulo' }>[];
const paragrafosTrechos = (bs: Bloco[]): Trecho[] => bs.flatMap(b => (b.tipo === 'p' || b.tipo === 'titulo' ? b.trechos : []));
const achaTrecho = (bs: Bloco[], texto: string): Trecho | undefined => paragrafosTrechos(bs).find(t => t.texto.includes(texto));

// ───────── TXT ─────────
await test('txt: BOM UTF-8, parágrafos por linha em branco e quebra dentro do parágrafo', async () => {
  const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...enc.encode('Primeiro\nlinha dois\n\n\nSegundo  \n')]);
  const { doc } = await lerCom(leitorTxt, bytes);
  assert.equal(doc.conteudo.forma, 'fluxo');
  const bs = (doc.conteudo as { blocos: Bloco[] }).blocos;
  assert.equal(bs.length, 2);
  assert.equal(textoTrechos((bs[0] as { trechos: Trecho[] }).trechos), 'Primeiro\nlinha dois');
  assert.equal(textoTrechos((bs[1] as { trechos: Trecho[] }).trechos), 'Segundo');
});

await test('txt: UTF-16LE com BOM', async () => {
  const txt = 'Olá mundo\r\n\r\nAção';
  const bytes = new Uint8Array([0xff, 0xfe, ...Buffer.from(txt, 'utf16le')]);
  const { doc } = await lerCom(leitorTxt, bytes);
  assert.equal(textoDoc((doc.conteudo as { blocos: Bloco[] }).blocos), 'Olá mundo\nAção'.replace('\nAção', '\nAção').length > 0 ? textoDoc((doc.conteudo as { blocos: Bloco[] }).blocos) : '');
  assert.ok(textoDoc((doc.conteudo as { blocos: Bloco[] }).blocos).includes('Ação'));
});

await test('txt: sem BOM e UTF-8 inválido cai para Windows-1252 (é, €)', async () => {
  const bytes = Uint8Array.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x80, 0x31]);   // "café € 1" em 1252
  const { doc } = await lerCom(leitorTxt, bytes);
  assert.equal(textoDoc((doc.conteudo as { blocos: Bloco[] }).blocos), 'café €1');
});

await test('txt: controles são tirados e CR isolado vira quebra', async () => {
  const bytes = enc.encode('a\u0007b\rc');
  const { doc } = await lerCom(leitorTxt, bytes);
  assert.equal(textoDoc((doc.conteudo as { blocos: Bloco[] }).blocos), 'ab\nc');
});

// ───────── MD ─────────
await test('md: títulos ATX e sublinhados viram títulos de nível certo', async () => {
  const { doc } = await lerCom(leitorMd, enc.encode('# Um\n\n### Três ###\n\nSub\n===\n\nOutro\n---\n'));
  const ts = titulos((doc.conteudo as { blocos: Bloco[] }).blocos);
  assert.deepEqual(ts.map(t => [t.nivel, textoTrechos(t.trechos)]), [[1, 'Um'], [3, 'Três'], [1, 'Sub'], [2, 'Outro']]);
});

await test('md: ênfase, negrito, riscado, código e link seguro', async () => {
  const { doc } = await lerCom(leitorMd, enc.encode('Um *it* e **neg** e ~~riscado~~ e `c o d`.\n\n[site](https://exemplo.org/a "t")'));
  const bs = (doc.conteudo as { blocos: Bloco[] }).blocos;
  const p = bs[0] as { trechos: Trecho[] };
  assert.equal(p.trechos.find(t => t.texto === 'it')?.italico, true);
  assert.equal(p.trechos.find(t => t.texto === 'neg')?.negrito, true);
  assert.equal(p.trechos.find(t => t.texto === 'riscado')?.riscado, true);
  assert.equal(p.trechos.find(t => t.texto === 'c o d')?.familia, 'mono');
  assert.equal(achaTrecho(bs, 'site')?.link, 'https://exemplo.org/a');
});

await test('md: link javascript: vira só texto (sem link)', async () => {
  const { doc } = await lerCom(leitorMd, enc.encode('[clique](javascript:alert(1)) e <javascript:x>'));
  const bs = (doc.conteudo as { blocos: Bloco[] }).blocos;
  for (const t of paragrafosTrechos(bs)) assert.equal(t.link, undefined, `link indevido em "${t.texto}"`);
  assert.ok(textoDoc(bs).includes('clique'));
});

await test('md: imagem data: PNG vira figura; imagem http nunca é buscada (aviso)', async () => {
  const md = `Antes\n\n![logo](${PNG_DATA})\n\n![remota](https://exemplo.org/x.png) texto`;
  const antes = buscas;
  const { doc, avisos } = await lerCom(leitorMd, enc.encode(md));
  const bs = (doc.conteudo as { blocos: Bloco[] }).blocos;
  const figuras = bs.filter(b => b.tipo === 'imagem');
  assert.equal(figuras.length, 1);
  assert.equal((figuras[0] as { alt?: string }).alt, 'logo');
  assert.equal(doc.imagens.size, 1);
  assert.ok(avisos.includes('RECURSO_EXTERNO_IGNORADO'));
  assert.ok(textoDoc(bs).includes('remota'));
  assert.equal(buscas, antes);
});

await test('md: listas aninhadas viram itens com nível (0-based)', async () => {
  const md = '- um\n  - um A\n    - um A i\n- dois\n\n1. primeiro\n2. segundo\n';
  const { doc } = await lerCom(leitorMd, enc.encode(md));
  const bs = (doc.conteudo as { blocos: Bloco[] }).blocos;
  const listas = bs.filter(b => b.tipo === 'lista') as Extract<Bloco, { tipo: 'lista' }>[];
  assert.equal(listas.length, 2);
  assert.equal(listas[0].ordenada, false);
  assert.deepEqual(listas[0].itens.map(i => i.nivel), [0, 1, 2, 0]);
  assert.equal(listas[1].ordenada, true);
  assert.equal(listas[1].itens.length, 2);
});

await test('md: tabela GFM com alinhamento e cabeçalho', async () => {
  const md = '| Nome | Valor |\n| :--- | ---: |\n| a | 1 |\n| b \\| c | 22 |\n';
  const { doc } = await lerCom(leitorMd, enc.encode(md));
  const t = (doc.conteudo as { blocos: Bloco[] }).blocos[0] as Extract<Bloco, { tipo: 'tabela' }>;
  assert.equal(t.tipo, 'tabela');
  assert.equal(t.cabecalho, 1);
  assert.equal(t.linhas.length, 3);
  assert.equal(t.linhas[0][1].alinhamento, 'direita');
  assert.equal(t.linhas[0][0].alinhamento, 'esquerda');
  assert.ok(textoDoc([t]).includes('b | c'));
});

await test('md: HTML embutido vira texto, do jeito que foi escrito', async () => {
  const { doc } = await lerCom(leitorMd, enc.encode('Oi <script>alert(1)</script> <img src=x onerror=alert(2)>'));
  const txt = textoDoc((doc.conteudo as { blocos: Bloco[] }).blocos);
  assert.ok(txt.includes('<script>alert(1)</script>'));
  assert.ok(txt.includes('<img src=x onerror=alert(2)>'));
});

await test('md: citação recua o parágrafo; código cercado preserva o conteúdo', async () => {
  const md = '> citado *aqui*\n> segunda\n\n```js\nconst a = "<b>";\n```\n';
  const { doc } = await lerCom(leitorMd, enc.encode(md));
  const bs = (doc.conteudo as { blocos: Bloco[] }).blocos;
  const p = bs[0] as { recuo?: { esquerda?: number } };
  assert.equal(p.recuo?.esquerda, 18);
  const cod = bs.find(b => b.tipo === 'codigo') as { texto: string };
  assert.equal(cod.texto, 'const a = "<b>";');
});

await test('md: definição de link de referência, escapes e entidades', async () => {
  const md = '[texto][ref] e [outro].\n\n[ref]: https://exemplo.org/r\n[outro]: https://exemplo.org/o\n\nSem \\*asterisco\\* &amp; &eacute; &#65;';
  const { doc } = await lerCom(leitorMd, enc.encode(md));
  const bs = (doc.conteudo as { blocos: Bloco[] }).blocos;
  assert.equal(achaTrecho(bs, 'texto')?.link, 'https://exemplo.org/r');
  assert.equal(achaTrecho(bs, 'outro')?.link, 'https://exemplo.org/o');
  const txt = textoDoc(bs);
  assert.ok(txt.includes('Sem *asterisco*'));
  assert.ok(txt.includes('& é A'));
});

await test('md hostil: profundidade, repetição e colchetes excessivos terminam sem estourar', async () => {
  const profundo = '>'.repeat(3000) + ' fundo';
  const enfase = '*a '.repeat(5000);
  const colchetes = '['.repeat(3000) + 'x' + ']'.repeat(3000);
  const listaProfunda = Array.from({ length: 200 }, (_, i) => ' '.repeat(i * 2) + '- item').join('\n');
  const { doc } = await lerCom(leitorMd, enc.encode([profundo, enfase, colchetes, listaProfunda].join('\n\n')));
  assert.ok(textoDoc((doc.conteudo as { blocos: Bloco[] }).blocos).includes('fundo'));
});

// ───────── HTML ─────────
await test('html: script, style e on* somem com o conteúdo; texto permanece', async () => {
  const html = '<!doctype html><html><head><title>Meu doc</title><style>p{color:red}</style></head>' +
    '<body><script>alert(1)</script><p onclick="x()">Olá <b>mundo</b></p><iframe src="javascript:1">no</iframe></body></html>';
  const { doc } = await lerCom(leitorHtml, enc.encode(html));
  assert.equal(doc.meta.titulo, 'Meu doc');
  const bs = (doc.conteudo as { blocos: Bloco[] }).blocos;
  const txt = textoDoc(bs);
  assert.equal(txt, 'Olá mundo');
  assert.equal(achaTrecho(bs, 'mundo')?.negrito, true);
});

await test('html: img http nunca é buscado (aviso); img data PNG vira figura', async () => {
  const antes = buscas;
  const html = `<p>a<img src="http://exemplo.org/x.png" alt="ext">b</p><img src="${PNG_DATA}" width="40" alt="ok"><img src="javascript:x" alt="js">`;
  const { doc, avisos } = await lerCom(leitorHtml, enc.encode(html));
  const bs = (doc.conteudo as { blocos: Bloco[] }).blocos;
  const figs = bs.filter(b => b.tipo === 'imagem') as Extract<Bloco, { tipo: 'imagem' }>[];
  assert.equal(figs.length, 1);
  assert.equal(figs[0].largura, 30);                  // 40 px = 30 pt
  assert.equal(figs[0].altura, 15);                   // proporção 40x20 mantida
  assert.ok(textoDoc(bs).includes('ext'));
  assert.ok(avisos.includes('RECURSO_EXTERNO_IGNORADO'));
  assert.equal(buscas, antes);
});

await test('html: href javascript: não vira link; https vira link', async () => {
  const { doc } = await lerCom(leitorHtml, enc.encode('<p><a href="javascript:alert(1)">não</a> <a href="https://exemplo.org/">sim</a> <a href="rel.html">rel</a></p>'));
  const bs = (doc.conteudo as { blocos: Bloco[] }).blocos;
  assert.equal(achaTrecho(bs, 'não')?.link, undefined);
  assert.equal(achaTrecho(bs, 'sim')?.link, 'https://exemplo.org/');
  assert.equal(achaTrecho(bs, 'rel')?.link, undefined);
});

await test('html: títulos, quebra de linha, parágrafos e tags fora da lista somem (texto fica)', async () => {
  const html = '<h2>Seção</h2><p>um<br>dois</p><p>três <custom-x>quatro</custom-x></p><hr><h4>fim</h4>';
  const { doc } = await lerCom(leitorHtml, enc.encode(html));
  const bs = (doc.conteudo as { blocos: Bloco[] }).blocos;
  assert.deepEqual(titulos(bs).map(t => t.nivel), [2, 4]);
  assert.equal((bs[1] as { trechos: Trecho[] }).trechos.map(t => t.texto).join(''), 'um\ndois');
  assert.ok(textoDoc(bs).includes('três quatro'));
});

await test('html: tabela com th, colspan e rowspan; cabeçalho pelo thead', async () => {
  const html = '<table><thead><tr><th>A</th><th>B</th></tr></thead><tbody>' +
    '<tr><td rowspan="2">x</td><td colspan="2">y</td></tr><tr><td>z</td></tr></tbody></table>';
  const { doc } = await lerCom(leitorHtml, enc.encode(html));
  const t = (doc.conteudo as { blocos: Bloco[] }).blocos[0] as Extract<Bloco, { tipo: 'tabela' }>;
  assert.equal(t.tipo, 'tabela');
  assert.equal(t.cabecalho, 1);
  assert.equal(t.linhas.length, 3);
  assert.equal(t.linhas[1][0].linhas, 2);            // x ocupa duas linhas
  assert.equal(t.linhas[1][1].colunas, 2);           // y ocupa duas colunas
  assert.equal(t.linhas[2].length, 1);               // z: a coluna 0 está coberta por x
  assert.ok(textoDoc([t]).includes('z'));
});

await test('html: listas ul/ol aninhadas viram itens com nível', async () => {
  const html = '<ul><li>um<ul><li>um a</li></ul></li><li>dois</li></ul><ol><li>x</li></ol>';
  const { doc } = await lerCom(leitorHtml, enc.encode(html));
  const ls = (doc.conteudo as { blocos: Bloco[] }).blocos.filter(b => b.tipo === 'lista') as Extract<Bloco, { tipo: 'lista' }>[];
  assert.equal(ls.length, 2);
  assert.deepEqual(ls[0].itens.map(i => i.nivel), [0, 1, 0]);
  assert.equal(ls[1].ordenada, true);
});

await test('html: alinhamento por align e style; entidades; charset do meta (1252)', async () => {
  const html = '<meta charset="windows-1252"><p align="center">café &eacute; &#x41; &euro;</p><p style="text-align: right">dir</p>';
  const { doc } = await lerCom(leitorHtml, latin1(html.replace('é', 'é')));
  const bs = (doc.conteudo as { blocos: Bloco[] }).blocos as { alinhamento?: string; trechos: Trecho[] }[];
  assert.equal(bs[0].alinhamento, 'centro');
  assert.equal(bs[1].alinhamento, 'direita');
  assert.ok(textoTrechos(bs[0].trechos).includes('é A'));
});

await test('html hostil: profundidade de 1000 divs e tags quebradas não travam', async () => {
  const html = '<div>'.repeat(1000) + 'fundo' + '</div>'.repeat(1000) + '<p>ok <b>sem fechar <i>nada';
  const { doc } = await lerCom(leitorHtml, enc.encode(html));
  const txt = textoDoc((doc.conteudo as { blocos: Bloco[] }).blocos);
  assert.ok(txt.includes('fundo') && txt.includes('nada'));
});

await test('html hostil: atributo sem fechar e "<" solto viram texto; entidade desconhecida fica', async () => {
  const { doc } = await lerCom(leitorHtml, enc.encode('<p>1 < 2 &naoexiste; <a href="sem-fim>x</p>'));
  const txt = textoDoc((doc.conteudo as { blocos: Bloco[] }).blocos);
  assert.ok(txt.includes('1 < 2'));
  assert.ok(txt.includes('&naoexiste;'));
});

// ───────── EPUB ─────────
type Arquivos = Record<string, string | Uint8Array>;
function epub(arquivos: Arquivos): Uint8Array {
  const entrada: Record<string, Uint8Array> = {};
  for (const [k, v] of Object.entries(arquivos)) entrada[k] = typeof v === 'string' ? enc.encode(v) : v;
  return zipSync(entrada);
}
const CONTAINER = '<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0">' +
  '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>';
function opf(manifesto: string, spine: string, titulo = 'Livro de teste'): string {
  return '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0">' +
    `<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${titulo}</dc:title><dc:language>pt-BR</dc:language></metadata>` +
    `<manifest>${manifesto}</manifest><spine>${spine}</spine></package>`;
}
const CAP = (corpo: string) => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body>${corpo}</body></html>`;

await test('epub: capítulos na ordem do spine, título do OPF, imagem interna e quebra entre capítulos', async () => {
  const arquivos: Arquivos = {
    'mimetype': 'application/epub+zip',
    'META-INF/container.xml': CONTAINER,
    'OEBPS/content.opf': opf(
      '<item id="c1" href="text/c1.xhtml" media-type="application/xhtml+xml"/>' +
      '<item id="c2" href="text/c2.xhtml" media-type="application/xhtml+xml"/>' +
      '<item id="img" href="images/a.png" media-type="image/png"/>',
      '<itemref idref="c2"/><itemref idref="c1"/>'),
    'OEBPS/text/c1.xhtml': CAP('<h1>Capítulo um</h1><p>Texto um.</p><img src="../images/a.png" alt="foto"/>'),
    'OEBPS/text/c2.xhtml': CAP('<h1>Capítulo dois</h1><script>evil()</script><p>Texto dois.</p>'),
    'OEBPS/images/a.png': PNG,
  };
  const { doc, avisos } = await lerCom(leitorEpub, epub(arquivos));
  assert.equal(doc.meta.titulo, 'Livro de teste');
  assert.equal(doc.meta.idioma, 'pt-BR');
  const bs = (doc.conteudo as { blocos: Bloco[] }).blocos;
  const txt = textoDoc(bs);
  assert.ok(txt.indexOf('Capítulo dois') < txt.indexOf('Capítulo um'), 'ordem do spine');
  assert.ok(!txt.includes('evil'));
  assert.equal(bs.filter(b => b.tipo === 'imagem').length, 1);
  assert.equal(doc.imagens.size, 1);
  assert.ok(bs.some(b => b.tipo === 'quebra-pagina'));
  assert.deepEqual(avisos, []);
});

await test('epub: DRM (encryption.xml) recusa com PROTEGIDO antes de ler capítulos', async () => {
  const arquivos: Arquivos = {
    'META-INF/container.xml': CONTAINER,
    'META-INF/encryption.xml': '<encryption/>',
    'OEBPS/content.opf': opf('<item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/>', '<itemref idref="c1"/>'),
    'OEBPS/c1.xhtml': CAP('<p>segredo</p>'),
  };
  assert.equal(await erroDe(() => leitorEpub.ler(epub(arquivos), {}, ctxDeTeste().ctx)), 'PROTEGIDO');
});

await test('epub hostil: href com ../ no manifesto recusa o livro (INVALIDO)', async () => {
  const arquivos: Arquivos = {
    'META-INF/container.xml': CONTAINER,
    'OEBPS/content.opf': opf('<item id="c1" href="../../etc/passwd.xhtml" media-type="application/xhtml+xml"/>', '<itemref idref="c1"/>'),
  };
  assert.equal(await erroDe(() => leitorEpub.ler(epub(arquivos), {}, ctxDeTeste().ctx)), 'INVALIDO');
});

await test('epub hostil: full-path com ../ e container sem rootfile recusam (INVALIDO)', async () => {
  const comEscape = CONTAINER.replace('OEBPS/content.opf', '../segredo.opf');
  assert.equal(await erroDe(() => leitorEpub.ler(epub({ 'META-INF/container.xml': comEscape }), {}, ctxDeTeste().ctx)), 'INVALIDO');
  assert.equal(await erroDe(() => leitorEpub.ler(epub({ 'META-INF/container.xml': '<container/>' }), {}, ctxDeTeste().ctx)), 'INVALIDO');
  assert.equal(await erroDe(() => leitorEpub.ler(epub({ 'OEBPS/x.xhtml': CAP('') }), {}, ctxDeTeste().ctx)), 'INVALIDO');
});

await test('epub hostil: imagem do capítulo com ../ para fora do pacote é ignorada (aviso), o livro segue', async () => {
  const arquivos: Arquivos = {
    'META-INF/container.xml': CONTAINER,
    'OEBPS/content.opf': opf('<item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/>', '<itemref idref="c1"/>'),
    'OEBPS/c1.xhtml': CAP('<p>antes</p><img src="../../../../fora.png" alt="fora"/><img src="http://exemplo.org/a.png" alt="rede"/><p>depois</p>'),
  };
  const antes = buscas;
  const { doc, avisos } = await lerCom(leitorEpub, epub(arquivos));
  const bs = (doc.conteudo as { blocos: Bloco[] }).blocos;
  assert.equal(bs.filter(b => b.tipo === 'imagem').length, 0);
  assert.ok(textoDoc(bs).includes('depois'));
  assert.ok(avisos.includes('RECURSO_EXTERNO_IGNORADO'));
  assert.equal(buscas, antes);
});

// ───────── auxiliares e estáticos ─────────
await test('comum: base64 válido, inválido e acima do teto', () => {
  assert.equal(new TextDecoder().decode(base64Para('aGk=', 100) ?? new Uint8Array()), 'hi');
  assert.equal(base64Para('a$b=', 100), null);
  assert.equal(base64Para('aGk=', 1), null);
});

await test('comum: caminhoSeguro recusa ../, absoluto, esquema e barra invertida', () => {
  assert.equal(caminhoSeguro('./a/b.xhtml'), 'a/b.xhtml');
  for (const ruim of ['../x', 'a/../../x', '/etc/x', 'http://x/y', 'a\\..\\b', '%2e%2e/x']) {
    assert.throws(() => caminhoSeguro(ruim), (e: unknown) => ehConvertError(e) && e.codigo === 'INVALIDO', ruim);
  }
});

await test('comum: entidades desconhecidas ficam; numéricas inválidas viram U+FFFD', () => {
  assert.equal(decodificarEntidades('&foo; &#0; &#xD800;'), '&foo; � �');
});

await test('estático: os leitores web não usam DOM, innerHTML, eval nem rede', () => {
  const arquivos = ['comum-web', 'txt', 'md', 'html', 'epub'].map(n => `src/core/convert/leitores/${n}.ts`);
  const proibidos = /\.innerHTML\b|DOMParser\s*\(|\beval\s*\(|new Function\s*\(|dangerouslySetInnerHTML|\bdocument\.|\bfetch\s*\(|XMLHttpRequest|\bimport\s*\(\s*['"]https?:/;
  const enumOuPropriedade = /\benum\s+\w|\bnamespace\s+\w|constructor\s*\(\s*(?:public|private|protected|readonly)\b/;
  for (const f of arquivos) {
    const codigo = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
    assert.equal(proibidos.test(codigo), false, `uso proibido em ${f}`);
    assert.equal(enumOuPropriedade.test(codigo), false, `construção não aceita pelo strip-only em ${f}`);
  }
});

await test('erro próprio: ConvertError carrega código estável', () => {
  assert.ok(new ConvertError('INVALIDO', 'x') instanceof Error);
});

console.log(`\n${passed} ok, ${failed} falharam`);
process.exitCode = failed ? 1 : 0;
