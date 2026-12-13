// tests/convert-base.test.ts : fundação do conversor (C01, Bento). Roda com: node tests/convert-base.test.ts
// Cobre o §6.4 da arquitetura: ZIP ida e volta em fluxo; bomba, duplicada, '..', DOCTYPE e profundidade recusados;
// cancelamento no meio; adaptadores; progresso que nunca diminui. Amostras hostis são GERADAS aqui (nada baixado).
import assert from 'node:assert/strict';
import { zipSync } from 'fflate';
import { ConvertError } from '../src/core/convert/erros.ts';
import { LIMITES } from '../src/core/convert/limites.ts';
import { EscritorXml, escaparAtributo, escaparTexto, limparXml } from '../src/core/convert/xml/escrever.ts';
import { elemento, elementos, lerXml, textoDe } from '../src/core/convert/xml/sax.ts';
import { abrirZip, resolverNoPacote } from '../src/core/convert/zip/ler.ts';
import { EscritorZip } from '../src/core/convert/zip/escrever.ts';
import { crc32, lerDiretorio } from '../src/core/convert/zip/guarda.ts';
import { reconhecer, formatosDeSaida } from '../src/core/convert/formatos.ts';
import { ESCRITORES } from '../src/core/convert/registro.ts';
import { criarMedidor, fracaoGeral } from '../src/core/convert/progresso.ts';
import { adaptar, fixoParaFluxo, fluxoParaPlanilha, planilhaParaFluxo, textoDoBloco } from '../src/core/convert/adaptar.ts';
import { docVazio, PAGINA_A4 } from '../src/core/convert/modelo.ts';
import type { Aba, DocModel, Escritor, Leitor, Gravador, ArquivoGerado, FonteDePaginas } from '../src/core/convert/contrato.ts';
import { criarNucleo } from '../src/core/convert/nucleo.ts';
import type { DepsWorker } from '../src/core/convert/nucleo.ts';
import { ClienteConversao } from '../src/core/convert/cliente.ts';
import type { WorkerLike } from '../src/core/convert/cliente.ts';
import { executarPedido } from '../src/core/convert/job.ts';
import { cabecalhoImagem, criarCtx, limparMetadados } from '../src/core/convert/ctx.ts';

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
  assert.equal(codigoDe(erro), codigo, `código`);
}
const enc = new TextEncoder(), dec = new TextDecoder();
function concat(partes: Uint8Array[]): Uint8Array {
  const total = partes.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total); let o = 0;
  for (const p of partes) { out.set(p, o); o += p.length; }
  return out;
}
const u32le = (b: Uint8Array, o: number, v: number) => { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; };
const u16le = (b: Uint8Array, o: number, v: number) => { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; };
const acharAssinatura = (b: Uint8Array, sig: number): number => {
  for (let i = 0; i + 4 <= b.length; i++) if ((b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0 === sig) return i;
  return -1;
};

/** Monta um ZIP à mão (entradas guardadas, sem compressão): para os casos que um escritor honesto não produz. */
function zipCru(entradas: { nome: string; dados: Uint8Array; flags?: number }[]): Uint8Array {
  const partes: Uint8Array[] = []; const centrais: Uint8Array[] = []; let off = 0;
  for (const e of entradas) {
    const nome = enc.encode(e.nome);
    const loc = new Uint8Array(30 + nome.length);
    u32le(loc, 0, 0x04034b50); u16le(loc, 6, e.flags ?? 0); u16le(loc, 8, 0);
    u32le(loc, 14, crc32(e.dados)); u32le(loc, 18, e.dados.length); u32le(loc, 22, e.dados.length);
    u16le(loc, 26, nome.length); loc.set(nome, 30);
    const cen = new Uint8Array(46 + nome.length);
    u32le(cen, 0, 0x02014b50); u16le(cen, 8, e.flags ?? 0); u16le(cen, 10, 0);
    u32le(cen, 16, crc32(e.dados)); u32le(cen, 20, e.dados.length); u32le(cen, 24, e.dados.length);
    u16le(cen, 28, nome.length); u32le(cen, 42, off); cen.set(nome, 46);
    partes.push(loc, e.dados); centrais.push(cen); off += loc.length + e.dados.length;
  }
  const dir = concat(centrais);
  const fim = new Uint8Array(22);
  u32le(fim, 0, 0x06054b50); u16le(fim, 8, entradas.length); u16le(fim, 10, entradas.length);
  u32le(fim, 12, dir.length); u32le(fim, 16, off);
  return concat([...partes, dir, fim]);
}

/** Um PNG mínimo com um bloco tEXt (metadado) e a imagem 2x3. */
function pngComTexto(): Uint8Array {
  const chunk = (tipo: string, dados: Uint8Array) => {
    const c = new Uint8Array(12 + dados.length);
    c[0] = dados.length >>> 24; c[1] = (dados.length >>> 16) & 255; c[2] = (dados.length >>> 8) & 255; c[3] = dados.length & 255;
    c.set(enc.encode(tipo), 4); c.set(dados, 8);
    return c;
  };
  const ihdr = new Uint8Array(13); ihdr[3] = 2; ihdr[7] = 3; ihdr[8] = 8; ihdr[9] = 2;
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return concat([sig, chunk('IHDR', ihdr), chunk('tEXt', enc.encode('Autor\0Fulano')), chunk('IDAT', new Uint8Array([1, 2, 3])), chunk('IEND', new Uint8Array(0))]);
}

// ───────── XML ─────────

await test('XML: DOCTYPE e ENTITY são recusados (XXE e bilhão de risadas)', () => {
  assert.throws(() => lerXml('<!DOCTYPE r [<!ENTITY x "y">]><r>&x;</r>'), (e: unknown) => codigoDe(e) === 'INVALIDO');
  assert.throws(() => lerXml('<!ENTITY x "y"><r/>'), (e: unknown) => codigoDe(e) === 'INVALIDO');
  assert.throws(() => lerXml('<!ELEMENT r ANY><r/>'), (e: unknown) => codigoDe(e) === 'INVALIDO');
  assert.throws(() => lerXml('<r>&xxe;</r>'), (e: unknown) => codigoDe(e) === 'INVALIDO', 'entidade desconhecida');
});

await test('XML: profundidade 256 passa e 257 é recusada', () => {
  const aninhado = (n: number) => '<a>'.repeat(n) + '</a>'.repeat(n);
  assert.ok(lerXml(aninhado(256)));
  assert.throws(() => lerXml(aninhado(257)), (e: unknown) => codigoDe(e) === 'INVALIDO');
});

await test('XML: referências válidas decodificam; inválidas são recusadas', () => {
  const r = lerXml('<r>&lt;&amp;A&#65;&#x42;</r>');
  assert.equal(textoDe(r), '<&AAB');
  assert.throws(() => lerXml('<r>&#0;</r>'), (e: unknown) => codigoDe(e) === 'INVALIDO');
  assert.throws(() => lerXml('<r>&#xD800;</r>'), (e: unknown) => codigoDe(e) === 'INVALIDO');
  assert.throws(() => lerXml('<r>a & b</r>'), (e: unknown) => codigoDe(e) === 'INVALIDO', '& solto');
  assert.throws(() => lerXml('<r>\u0001</r>'), (e: unknown) => codigoDe(e) === 'INVALIDO', 'controle');
});

await test('XML: preserva espaços, lê CDATA e normaliza espaço em atributo; estrutura quebrada é recusada', () => {
  const r = lerXml('<w:t xml:space="preserve" a="x\ny"> a  <![CDATA[<b>]]> </w:t>');
  assert.equal(textoDe(r), ' a  <b> ');
  assert.equal(r.atributos['a'], 'x y');
  assert.equal(r.atributos['xml:space'], 'preserve');
  assert.throws(() => lerXml('<a><b></a></b>'), (e: unknown) => codigoDe(e) === 'INVALIDO', 'cruzadas');
  assert.throws(() => lerXml('<a>'), (e: unknown) => codigoDe(e) === 'INVALIDO', 'sem fechar');
  assert.throws(() => lerXml('<a/><b/>'), (e: unknown) => codigoDe(e) === 'INVALIDO', 'duas raízes');
  assert.throws(() => lerXml('<a x="1" x="2"/>'), (e: unknown) => codigoDe(e) === 'INVALIDO', 'atributo repetido');
  assert.throws(() => lerXml('texto<a/>'), (e: unknown) => codigoDe(e) === 'INVALIDO', 'texto antes da raiz');
  assert.throws(() => lerXml('<a x=1/>'), (e: unknown) => codigoDe(e) === 'INVALIDO', 'atributo sem aspas');
});

await test('XML: árvore, elementos por nome local e tamanho máximo', () => {
  const r = lerXml('<w:p xmlns:w="u"><w:r><w:t>oi</w:t></w:r><w:r><w:t>!</w:t></w:r></w:p>');
  assert.equal(elementos(r, 'r').length, 2);
  assert.equal(textoDe(elemento(r, 'r')!), 'oi');
  assert.throws(() => lerXml('<a>' + 'x'.repeat(100) + '</a>', { tamanhoMaximo: 50 }), (e: unknown) => codigoDe(e) === 'EXPANDE_DEMAIS');
});

await test('XML: escape seguro e limpeza de caracteres proibidos', () => {
  assert.equal(escaparTexto('a<b&c>\u0000d'), 'a&lt;b&amp;c&gt;d');
  assert.equal(escaparAtributo('"x"\n\t'), '&quot;x&quot;&#10;&#9;');
  assert.equal(limparXml('￾ok\uD800'), 'ok');
  assert.equal(escaparTexto('tab\tok'), 'tab\tok', 'tab é permitido');
});

await test('XML: EscritorXml gera XML que o leitor aceita e devolve o mesmo texto', () => {
  const e = new EscritorXml().declaracao();
  e.abrir('doc', { versao: 2, nome: 'a"b\nc' }).abrir('p').texto('<x> & "y"\u0002').fechar().vazio('br').fechar('doc');
  const xml = e.resultado();
  assert.ok(xml.startsWith('<?xml'));
  const r = lerXml(xml);
  assert.equal(r.atributos['nome'], 'a"b\nc');
  assert.equal(textoDe(elemento(r, 'p')!), '<x> & "y"');
  assert.throws(() => new EscritorXml().abrir('1ruim'), (x: unknown) => codigoDe(x) === 'INTERNO');
  assert.throws(() => new EscritorXml().abrir('a').fechar('b'), (x: unknown) => codigoDe(x) === 'INTERNO');
});

// ───────── ZIP ─────────

await test('ZIP ida e volta em fluxo: mimetype primeiro e sem compressão, pedaços limitados, reconhecido como ODT', async () => {
  const partes: Uint8Array[] = [];
  const saida = { escrever: async (p: Uint8Array) => { partes.push(p.slice(0)); }, fechar: async () => {} };
  const z = await EscritorZip.criar(saida, { mimetype: 'application/vnd.oasis.opendocument.text', pedaco: 1024 });
  const grande = new Uint8Array(300_000).map((_, i) => (i * 31 + (i >> 9)) & 255);
  await z.adicionar('content.xml', enc.encode('<doc>ola</doc>'));
  await z.adicionar('Pictures/dados.bin', grande);
  await z.fechar();
  assert.ok(partes.length > 1, 'saiu em vários pedaços');
  assert.ok(partes.slice(0, -1).every(p => p.length === 1024), 'pedaços do tamanho pedido');
  const bytes = concat(partes);
  assert.equal(reconhecer(bytes.subarray(0, 4096), 'x.odt'), 'odt');
  const arq = abrirZip(bytes);
  assert.equal(arq.entradas[0].nome, 'mimetype');
  assert.equal(arq.entradas[0].metodo, 0, 'mimetype sem compressão');
  assert.equal(dec.decode(arq.ler('mimetype')), 'application/vnd.oasis.opendocument.text');
  assert.equal(dec.decode(arq.ler('content.xml')), '<doc>ola</doc>');
  assert.ok(arq.ler('Pictures/dados.bin').every((v, i) => v === ((i * 31 + (i >> 9)) & 255)));
});

await test('ZIP do EPUB: reconhecido como EPUB pelo mimetype; duplicada e nome inválido no ESCRITOR também', async () => {
  const partes: Uint8Array[] = [];
  const z = await EscritorZip.criar({ escrever: async p => { partes.push(p.slice(0)); }, fechar: async () => {} }, { mimetype: 'application/epub+zip' });
  await z.adicionar('OEBPS/a.xhtml', enc.encode('<html/>'));
  await z.fechar();
  assert.equal(reconhecer(concat(partes).subarray(0, 4096), 'livro.epub'), 'epub');
  const z2 = await EscritorZip.criar({ escrever: async () => {}, fechar: async () => {} });
  await assert.rejects(z2.adicionar('../fora.txt', enc.encode('x')), (e: unknown) => codigoDe(e) === 'INVALIDO');
  await z2.adicionar('a.txt', enc.encode('x'));
  await assert.rejects(z2.adicionar('A.TXT', enc.encode('x')), (e: unknown) => codigoDe(e) === 'INTERNO');
});

await test('ZIP bomba: 5 MB de zeros (razão muito acima de 200:1) é recusado no diretório', () => {
  const bomba = zipSync({ 'z.bin': new Uint8Array(5 * 1024 * 1024) });
  assert.ok(bomba.length < 100_000, 'o arquivo de teste é pequeno de verdade');
  assert.throws(() => abrirZip(bomba), (e: unknown) => codigoDe(e) === 'EXPANDE_DEMAIS');
});

await test('ZIP com tamanho DECLARADO mentiroso: menor que o real é recusado na expansão; maior, também', () => {
  const dados = new Uint8Array(1000).map((_, i) => i & 127);
  const base = zipSync({ 'a.txt': dados });
  const menor = base.slice(); const maior = base.slice();
  for (const [arr, valor] of [[menor, 10], [maior, 2000]] as const) {
    const c = acharAssinatura(arr, 0x02014b50);
    u32le(arr, c + 24, valor);
    u32le(arr, acharAssinatura(arr, 0x04034b50) + 22, valor);
  }
  const arqMenor = abrirZip(menor);
  assert.throws(() => arqMenor.ler('a.txt'), (e: unknown) => codigoDe(e) === 'EXPANDE_DEMAIS', 'real acima do declarado');
  const arqMaior = abrirZip(maior);
  assert.throws(() => arqMaior.ler('a.txt'), (e: unknown) => codigoDe(e) === 'INVALIDO', 'real abaixo do declarado');
});

await test('ZIP com entrada duplicada (sem diferenciar maiúsculas), nomes com ".." , "/" e "C:" são recusados', () => {
  const x = enc.encode('x');
  assert.throws(() => abrirZip(zipCru([{ nome: 'A.xml', dados: x }, { nome: 'a.xml', dados: x }])), (e: unknown) => codigoDe(e) === 'INVALIDO', 'duplicada');
  assert.throws(() => abrirZip(zipCru([{ nome: '../x.xml', dados: x }])), (e: unknown) => codigoDe(e) === 'INVALIDO', '..');
  assert.throws(() => abrirZip(zipCru([{ nome: '/x.xml', dados: x }])), (e: unknown) => codigoDe(e) === 'INVALIDO', 'absoluto');
  assert.throws(() => abrirZip(zipCru([{ nome: 'C:x.xml', dados: x }])), (e: unknown) => codigoDe(e) === 'INVALIDO', 'unidade');
  assert.throws(() => abrirZip(zipCru([{ nome: 'pasta/../../x', dados: x }])), (e: unknown) => codigoDe(e) === 'INVALIDO', 'sai da raiz');
  assert.equal(abrirZip(zipCru([{ nome: 'ok/a.xml', dados: x }])).tem('ok/a.xml'), true, 'o caso bom passa');
});

await test('ZIP cifrado é PROTEGIDO; resolverNoPacote não sobe acima da raiz nem aceita URL', () => {
  assert.throws(() => abrirZip(zipCru([{ nome: 'a.xml', dados: enc.encode('x'), flags: 1 }])), (e: unknown) => codigoDe(e) === 'PROTEGIDO');
  assert.equal(resolverNoPacote('word/document.xml', '../media/a.png'), 'media/a.png');
  assert.equal(resolverNoPacote('a/b.xml', '/c/d.xml'), 'c/d.xml');
  assert.equal(resolverNoPacote('a.xml', './x%20y.png'), 'x y.png');
  assert.throws(() => resolverNoPacote('word/document.xml', '../../x'), (e: unknown) => codigoDe(e) === 'INVALIDO');
  assert.throws(() => resolverNoPacote('a.xml', 'https://exemplo.invalido/x.png'), (e: unknown) => codigoDe(e) === 'INVALIDO');
  assert.throws(() => resolverNoPacote('a.xml', 'javascript:alert(1)'), (e: unknown) => codigoDe(e) === 'INVALIDO');
});

await test('lerDiretorio: a conferência não expande nada (entrada hostil não chega ao Inflate)', () => {
  const dir = lerDiretorio(zipSync({ 'a.txt': enc.encode('oi') }));
  assert.equal(dir.length, 1);
  assert.equal(dir[0].nome, 'a.txt');
});

// ───────── imagem (Ctx) ─────────

await test('imagem: PNG tem o tamanho lido do cabeçalho e os metadados (tEXt) somem na cópia', () => {
  const png = pngComTexto();
  assert.deepEqual(cabecalhoImagem(png), { mime: 'image/png', largura: 2, altura: 3 });
  const limpo = limparMetadados(png, 'image/png');
  assert.equal(dec.decode(limpo).includes('tEXt'), false);
  assert.equal(cabecalhoImagem(limpo)?.largura, 2);
  assert.equal(cabecalhoImagem(new Uint8Array([0x47, 0x49, 0x46, 0x38])), null, 'GIF não é aceito sem decodificador');
});

await test('imagem: duplicada é guardada uma vez (hash do conteúdo); GIF sem decodificador é NAO_SUPORTADO', async () => {
  const imagens = new Map();
  const ctx = criarCtx({ nomeBase: 'x', conferir() {}, async ceder() {}, progresso() {}, imagens, lerFonte: async () => new Uint8Array(0) });
  const a = await ctx.imagem(pngComTexto());
  const b = await ctx.imagem(pngComTexto());
  assert.equal(a.id, b.id);
  assert.equal(imagens.size, 1);
  await assert.rejects(ctx.imagem(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])), (e: unknown) => codigoDe(e) === 'NAO_SUPORTADO');
  await assert.rejects(ctx.fonte('../segredo.ttf'), (e: unknown) => codigoDe(e) === 'INTERNO');
});

// ───────── formatos ─────────

await test('reconhecer: PDF, DOCX pela extensão dentro da família ZIP, texto; sem assinatura de texto binário', () => {
  assert.equal(reconhecer(enc.encode('%PDF-1.7 ...'), 'a.pdf'), 'pdf');
  assert.equal(reconhecer(enc.encode('oi mundo'), 'nota.txt'), 'txt');
  assert.equal(reconhecer(new Uint8Array([0, 1, 2, 0, 3]), 'nota.txt'), null, 'binário com extensão de texto');
  // C07: a lista de saídas vem dos escritores registrados (não de uma tabela fixa)
  assert.ok(formatosDeSaida('txt').includes('pdf'), 'pdf sempre entra para quem não é PDF (se registrado)');
  assert.ok(formatosDeSaida('txt').every(f => ESCRITORES[f]), 'só formatos com escritor registrado');
  assert.ok(!formatosDeSaida('txt').includes('xlsx'), 'texto não vai para planilha');
  assert.deepEqual(formatosDeSaida('pdf'), Object.keys(ESCRITORES).filter(f => f !== 'pdf'));
  assert.ok(!formatosDeSaida('pdf').includes('pdf'));
});

// ───────── adaptadores ─────────

await test('adaptadores: planilha→fluxo, fluxo→planilha, fixo→fluxo; caminho inexistente é NAO_SUPORTADO', () => {
  const planilha: DocModel = { meta: {}, imagens: new Map(), avisos: [], conteudo: { forma: 'planilha', abas: [{ nome: 'Vendas', linhas: [[{ t: 'texto', v: 'item' }, { t: 'numero', v: 1234.5 }], [null, { t: 'logico', v: true }]] } as Aba] } };
  const fluxo = adaptar(planilha, ['fluxo']);
  assert.equal(fluxo.conteudo.forma, 'fluxo');
  assert.equal(fluxo.conteudo.forma === 'fluxo' && fluxo.conteudo.blocos[0].tipo, 'titulo');
  const tabela = fluxo.conteudo.forma === 'fluxo' ? fluxo.conteudo.blocos[1] : null;
  assert.equal(tabela?.tipo, 'tabela');
  assert.equal(tabela && tabela.tipo === 'tabela' && textoDoBloco(tabela), 'item\t1234,5\n\tVERDADEIRO');
  const voltou = fluxoParaPlanilha(fluxo);
  assert.equal(voltou.conteudo.forma, 'planilha');
  const doc = docVazio('fixo');
  doc.conteudo = { forma: 'fixo', paginas: [{ pagina: PAGINA_A4, caixas: [
    { x: 300, y: 100, largura: 50, altura: 10, linhas: [[{ texto: 'direita' }]] },
    { x: 10, y: 100, largura: 50, altura: 10, linhas: [[{ texto: 'esquerda' }]] },
    { x: 10, y: 20, largura: 50, altura: 10, linhas: [[{ texto: 'topo' }]] },
  ], imagens: [] }] };
  const ordem = fixoParaFluxo(doc).conteudo;
  assert.equal(ordem.forma === 'fluxo' && ordem.blocos.map(b => (b.tipo === 'p' ? b.trechos[0].texto : b.tipo)).join('|'), 'topo|esquerda|direita');
  assert.throws(() => adaptar(docVazio('fluxo'), ['fixo']), (e: unknown) => codigoDe(e) === 'NAO_SUPORTADO');
  assert.ok(planilhaParaFluxo(planilha).conteudo.forma === 'fluxo');
});

// ───────── progresso ─────────

await test('progresso: a fração nunca diminui (sequências aleatórias) e chega a 1 só no fim', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let rodada = 0; rodada < 200; rodada++) {
    const emitidos: number[] = [];
    let agora = 0;
    const m = criarMedidor(p => emitidos.push(p.fracao), { arquivos: 3, intervaloMs: 100, agora: () => agora });
    let etapa = 0; let arq = 1;
    for (let k = 0; k < 40; k++) {
      agora += Math.floor(rnd() * 80);
      const r = rnd();
      if (r < 0.1 && arq < 3) { arq++; m.arquivo(arq); etapa = 0; }
      else if (r < 0.25 && etapa < 3) { etapa++; m.avancar(etapa as 0 | 1 | 2 | 3, 0, 10); }
      else if (r < 0.3) { m.ocr(rnd() < 0.5); }
      else m.avancar(etapa as 0 | 1 | 2 | 3, Math.floor(rnd() * 10), 10);
    }
    m.fim();
    for (let i = 1; i < emitidos.length; i++) assert.ok(emitidos[i] >= emitidos[i - 1], 'não diminui');
    assert.equal(emitidos[emitidos.length - 1], 1, 'fim = 1');
    assert.ok(emitidos.slice(0, -1).every(f => f < 1), 'só o fim chega a 1');
  }
  assert.equal(fracaoGeral({ arquivo: 1, arquivos: 1, etapa: 0, feito: 0, total: 0 }), 0);
});

await test('progresso: no máximo 10 mensagens por segundo dentro da mesma etapa (troca de etapa passa sempre)', () => {
  let agora = 0; const emitidos: number[] = [];
  const m = criarMedidor(() => emitidos.push(1), { arquivos: 1, intervaloMs: 100, agora: () => agora });
  m.avancar(0, 0, 1000);
  for (let t = 0; t < 10_000; t++) { agora = t; m.avancar(0, t % 1000, 1000); }
  assert.ok(emitidos.length <= 105, `emitidos ${emitidos.length}`);
});

// ───────── núcleo, cliente e orquestrador (com MessageChannel de verdade) ─────────

function gravadorMemoria() {
  const bytesPorNome = new Map<string, Uint8Array>();
  const concluidos: ArquivoGerado[] = [];
  const estado = { abortados: 0, descartados: [] as ArquivoGerado[] };
  const gravador: Gravador = {
    async abrir(o) {
      const partes: Uint8Array[] = [];
      return {
        async escrever(p: Uint8Array) { partes.push(p.slice(0)); },
        async concluir() {
          const total = concat(partes);
          bytesPorNome.set(o.nome, total);
          const arq = { caminho: '/memoria/' + o.nome, nome: o.nome, tamanho: total.length, mime: o.mime };
          concluidos.push(arq);
          return arq;
        },
        async abortar() { estado.abortados++; },
      };
    },
    async descartar(lista) { estado.descartados.push(...lista); },
  };
  return { gravador, bytesPorNome, concluidos, estado };
}

const leitorTxt: Leitor = {
  formato: 'txt',
  reconhece: () => true,
  async ler(bytes, _o, ctx) {
    await ctx.ceder();
    const texto = dec.decode(bytes);
    ctx.progresso(1, 1);
    const doc = docVazio('fluxo');
    doc.conteudo = { forma: 'fluxo', pagina: PAGINA_A4, blocos: [{ tipo: 'p', trechos: [{ texto }] }] };
    return doc;
  },
};
const escritorPdf: Escritor = {
  formato: 'pdf',
  aceita: ['fluxo'],
  async escrever(_doc, _o, ctx, saida) {
    const arq = saida.arquivo(ctx.nomeBase + '.pdf', 'application/pdf');
    await arq.escrever(enc.encode('%PDF-1.4\n'));
    for (let k = 0; k < 10; k++) { await arq.escrever(new Uint8Array(2048).fill(65 + k)); await ctx.ceder(); }
    ctx.paginas(1);
    await arq.fechar();
  },
};
const escritorEpub: Escritor = {
  formato: 'epub',
  aceita: ['fluxo'],
  async escrever(doc, _o, ctx, saida) {
    const arq = saida.arquivo(ctx.nomeBase + '.epub', 'application/epub+zip');
    const z = await EscritorZip.criar(arq, { mimetype: 'application/epub+zip', pedaco: 2048, conferir: ctx.conferir });
    const corpo = doc.conteudo.forma === 'fluxo' ? doc.conteudo.blocos.map(textoDoBloco).join('\n') : '';
    const xml = new EscritorXml().declaracao().abrir('html').abrir('body').texto(corpo).fechar('body').fechar('html').resultado();
    for (let k = 0; k < 3; k++) await ctx.ceder();
    ctx.paginas(1);
    await z.adicionar('OEBPS/c.xhtml', enc.encode(xml), {});
    await z.fechar();
  },
};
const escritorLento: Escritor = {
  formato: 'epub',
  aceita: ['fluxo'],
  async escrever(_doc, _o, ctx, saida) {
    const arq = saida.arquivo('lento.epub', 'application/epub+zip');
    await arq.escrever(new Uint8Array(10));
    await arq.fechar();
    for (let k = 0; k < 1_000_000; k++) await ctx.ceder();   // laço cooperativo longo
  },
};

function depsPadrao(sobre: Partial<DepsWorker> = {}): DepsWorker {
  return {
    leitorDe: async f => { if (f !== 'txt') throw new ConvertError('NAO_SUPORTADO'); return leitorTxt; },
    escritorDe: async f => { if (f === 'pdf') return escritorPdf; if (f === 'epub') return escritorEpub; throw new ConvertError('NAO_SUPORTADO'); },
    lerFonte: async () => new Uint8Array(0),
    ...sobre,
  };
}

/** Worker de teste: o núcleo de verdade do outro lado de um MessageChannel (transferências reais). */
function workerEmMemoria(deps: DepsWorker): WorkerLike & { encerrado: boolean } {
  const canal = new MessageChannel();
  const nucleo = criarNucleo({ enviar: (m, t) => canal.port2.postMessage(m, t ?? []) }, deps);
  canal.port2.onmessage = (e: MessageEvent) => nucleo.receber(e.data);
  const w = {
    encerrado: false,
    onmessage: null as ((e: { data: unknown }) => void) | null,
    onerror: null as ((e: unknown) => void) | null,
    postMessage(m: unknown, t?: Transferable[]) { canal.port1.postMessage(m, t ?? []); },
    terminate() { w.encerrado = true; canal.port1.close(); canal.port2.close(); },
  };
  canal.port1.onmessage = (e: MessageEvent) => w.onmessage?.({ data: e.data });
  canal.port1.unref(); canal.port2.unref();           // o vigia mantém o processo vivo enquanto há trabalho
  return w;
}

/** Worker que não responde nunca (para o vigia e o cancelamento não cooperativo). */
function workerMudo(): WorkerLike & { encerrado: boolean } {
  return {
    encerrado: false, onmessage: null, onerror: null,
    postMessage() {},
    terminate() { (this as { encerrado: boolean }).encerrado = true; },
  };
}

const eventosVazios = { progresso() {}, async abrir() {}, async pedaco() {}, async fechar() {} };
const iniciarTxt = (id: number, bytes: Uint8Array) => ({ t: 'iniciar' as const, id, de: 'txt' as const, para: 'pdf' as const, nome: 'nota.txt', entrada: {}, saida: {}, bytes });

await test('núcleo + cliente por MessageChannel: converte, transfere os bytes e grava em pedaços', async () => {
  const cliente = new ClienteConversao({ criarWorker: () => workerEmMemoria(depsPadrao()) });
  const gravados: Uint8Array[] = [];
  const progresso: number[] = [];
  let semente = 3;
  const letras = Array.from({ length: 20000 }, () => { semente = (semente * 1103515245 + 12345) & 0x7fffffff; return 97 + (semente % 26); });
  const bytes = new Uint8Array(letras);
  const tamanhoAntes = bytes.byteLength;
  const fimP = cliente.executar(iniciarTxt(1, bytes), {
    progresso: p => progresso.push(p.feito),
    async abrir() {},
    async pedaco(m) { gravados.push(m.bytes.slice(0)); },
    async fechar() {},
  });
  assert.equal(bytes.byteLength, 0, `bytes transferidos (antes ${tamanhoAntes})`);
  const fim = await fimP;
  assert.equal(fim.t, 'fim');
  assert.ok(gravados.length > 1, 'gravou em pedaços');
  assert.equal(dec.decode(concat(gravados).subarray(0, 6)), '%PDF-1');
  assert.equal(cliente.ocupado, false);
});

await test('um trabalho por vez: o segundo rejeita com OCUPADO', async () => {
  const cliente = new ClienteConversao({ criarWorker: () => workerMudo(), semSinalMs: 5000 });
  const primeiro = cliente.executar(iniciarTxt(1, enc.encode('a')), eventosVazios);
  primeiro.catch(() => undefined);
  await falha(() => cliente.executar(iniciarTxt(2, enc.encode('b')), eventosVazios), 'OCUPADO');
  cliente.encerrar(undefined, new ConvertError('CANCELADO'), true);
});

await test('vigia: 120 s sem sinal (aqui 60 ms) encerra com SEM_RESPOSTA e mata o worker', async () => {
  const w = workerMudo();
  const cliente = new ClienteConversao({ criarWorker: () => w, semSinalMs: 60 });
  await falha(() => cliente.executar(iniciarTxt(1, enc.encode('a')), eventosVazios), 'SEM_RESPOSTA');
  assert.equal(w.encerrado, true);
});

await test('cancelamento não cooperativo: worker que ignora "cancelar" é morto em 2 s (aqui 60 ms) e rejeita CANCELADO', async () => {
  const w = workerMudo();
  const cliente = new ClienteConversao({ criarWorker: () => w, semSinalMs: 5000, cancelarMs: 60 });
  const ac = new AbortController();
  const p = cliente.executar(iniciarTxt(1, enc.encode('a')), eventosVazios, ac.signal);
  setTimeout(() => ac.abort(), 20);
  await falha(() => p, 'CANCELADO');
  assert.equal(w.encerrado, true, 'worker terminado');
});

await test('cancelamento no meio de um laço cooperativo: o worker para e devolve CANCELADO', async () => {
  const cliente = new ClienteConversao({ criarWorker: () => workerEmMemoria(depsPadrao({ leitorDe: async () => ({ formato: 'txt', reconhece: () => true, async ler(_b, _o, ctx) { for (let k = 0; k < 1e7; k++) await ctx.ceder(); return docVazio('fluxo'); } }) })) });
  const ac = new AbortController();
  const t0 = Date.now();
  const p = cliente.executar(iniciarTxt(1, enc.encode('a')), eventosVazios, ac.signal);
  setTimeout(() => ac.abort(), 30);
  await falha(() => p, 'CANCELADO');
  assert.ok(Date.now() - t0 < 2000, 'parou logo');
});

await test('orquestrador: cancelar no meio com um arquivo já gravado descarta o que foi concluído e aborta a gravação aberta', async () => {
  const mem = gravadorMemoria();
  const ac = new AbortController();
  const progresso: number[] = [];
  const entradas = [{ nome: 'um.txt', bytes: enc.encode('primeiro') }, { nome: 'dois.txt', bytes: enc.encode('segundo') }];
  const deps = {
    criarCliente: () => new ClienteConversao({ criarWorker: () => workerEmMemoria(depsPadrao({ leitorDe: async () => ({ ...leitorTxt, async ler(b, o, ctx) { if (dec.decode(b) === 'segundo') { ac.abort(); for (let k = 0; k < 1e6; k++) { await ctx.ceder(); } }   /* PDF PC: cancela quando o 2º arquivo começa (antes: setTimeout de 150 ms, que falhava de vez em quando com o PC ocupado) */ return leitorTxt.ler(b, o, ctx); } }) })) }),
    gravador: mem.gravador,
    fontesDePaginas: async () => null,
  };
  const p = executarPedido({ entradas, para: 'pdf' }, { progresso: x => progresso.push(x.fracao), sinal: ac.signal }, deps);
  await falha(() => p, 'CANCELADO');
  assert.equal(mem.estado.descartados.length, 1, 'o primeiro arquivo foi descartado');
  assert.ok(progresso.every((f, i) => i === 0 || f >= progresso[i - 1]), 'progresso sem recuo');
});

await test('orquestrador: sucesso de ponta a ponta com progresso que nunca diminui e fim em 1', async () => {
  const mem = gravadorMemoria();
  const progresso: number[] = [];
  const deps = { criarCliente: () => new ClienteConversao({ criarWorker: () => workerEmMemoria(depsPadrao()) }), gravador: mem.gravador, fontesDePaginas: async () => null };
  const r = await executarPedido({ entradas: [{ nome: 'nota.txt', bytes: enc.encode('texto '.repeat(200)) }, { nome: 'b.txt', bytes: enc.encode('x') }], para: 'pdf' }, { progresso: p => progresso.push(p.fracao), sinal: new AbortController().signal }, deps);
  assert.equal(r.arquivos.length, 2);
  assert.equal(dec.decode((mem.bytesPorNome.get('nota.pdf') ?? new Uint8Array(0)).subarray(0, 6)), '%PDF-1');
  for (let i = 1; i < progresso.length; i++) assert.ok(progresso[i] >= progresso[i - 1], 'não diminui');
  assert.equal(progresso[progresso.length - 1], 1);
});

await test('orquestrador: PDF pelas páginas (fonte falsa) chega ao worker e é gravado; sem fonte, NAO_SUPORTADO', async () => {
  const fonte: FonteDePaginas = {
    formato: 'pdf',
    async abrir() {
      return {
        paginas: 2,
        async extrair(indice) {
          return { crua: { indice, largura: 595, altura: 842, itens: [], tracos: [], imagens: [] }, imagens: [] };
        },
        async fechar() {},
      };
    },
  };
  const analisador = { async analisar(paginas: { indice: number }[]) { return { forma: 'fluxo' as const, pagina: PAGINA_A4, blocos: paginas.map(p => ({ tipo: 'p' as const, trechos: [{ texto: `p${p.indice}` }] })) }; } };
  const mem = gravadorMemoria();
  const deps = {
    criarCliente: () => new ClienteConversao({ criarWorker: () => workerEmMemoria(depsPadrao({ analisadorDe: async () => analisador })) }),
    gravador: mem.gravador,
    fontesDePaginas: async (f: string) => (f === 'pdf' ? fonte : null),
  };
  const pdf = enc.encode('%PDF-1.4\n' + 'x'.repeat(100));
  // o epub ainda não tem escritor registrado (C12/C05): o registro recebe um marcador só para este teste
  const guardado = ESCRITORES.epub;
  ESCRITORES.epub = (async () => ({})) as never;
  try {
  const r = await executarPedido({ entradas: [{ nome: 'manual.pdf', bytes: pdf }], para: 'epub' }, { progresso() {}, sinal: new AbortController().signal }, deps);
  assert.equal(r.paginas, 1);
  assert.equal(r.arquivos[0].nome, 'manual.epub');
  const semFonte = { ...deps, fontesDePaginas: async () => null };
  await falha(() => executarPedido({ entradas: [{ nome: 'manual.pdf', bytes: enc.encode('%PDF-1.4 ' + 'x'.repeat(10)) }], para: 'epub' }, { progresso() {}, sinal: new AbortController().signal }, semFonte), 'NAO_SUPORTADO');
  } finally {
    if (guardado === undefined) delete ESCRITORES.epub; else ESCRITORES.epub = guardado;
  }
});

console.log(`\n${passed} ok, ${failed} falharam`);
process.exitCode = failed ? 1 : 0;
