// tests/convert-escritores-texto.test.ts : escritores de texto da conversão (Fase C, pacote C05, Nina).
// Roda com: node tests/convert-escritores-texto.test.ts
// Cobre: TXT, MD, HTML, RTF, EPUB, ODT e CSV (src/core/convert/escritores). Confere XML bem formado (com o leitor
// XML da casa), escape de < & " e acentos, ZIP com mimetype primeiro e sem compressão (e reconhecido pelo
// reconhecer()), injeção de fórmula no CSV, ida e volta onde dá (ODT, EPUB, HTML, RTF), cabeçalho e rodapé
// descartados (TXT, MD, HTML, EPUB, CSV) ou mantidos (ODT, RTF), e cancelamento.
// Regras do fake de saída: um arquivo aberto de cada vez e transferência de buffer emulada (o nativo move o buffer
// inteiro): se um escritor passar os bytes do modelo direto, a imagem do modelo fica desligada e o teste falha.
import assert from 'node:assert/strict';
import { criarCtx } from '../src/core/convert/ctx.ts';
import { ConvertError } from '../src/core/convert/erros.ts';
import { reconhecer } from '../src/core/convert/formatos.ts';
import { docVazio, PAGINA_A4 } from '../src/core/convert/modelo.ts';
import type { Bloco, DocModel, ImagemDoc, Saida, ArquivoSaida, Valor } from '../src/core/convert/contrato.ts';
import { escritor as txt } from '../src/core/convert/escritores/txt.ts';
import { escritor as md } from '../src/core/convert/escritores/md.ts';
import { escritor as html } from '../src/core/convert/escritores/html.ts';
import { escritor as rtf } from '../src/core/convert/escritores/rtf.ts';
import { escritor as epub } from '../src/core/convert/escritores/epub.ts';
import { escritor as odt } from '../src/core/convert/escritores/odt.ts';
import { escritor as csv } from '../src/core/convert/escritores/csv.ts';
import { arvoreDeItens } from '../src/core/convert/escritores/comum.ts';
import { escaparAtributo, escaparTexto } from '../src/core/convert/xml/escrever.ts';
import { lerXml, textoDe } from '../src/core/convert/xml/sax.ts';
import type { No } from '../src/core/convert/xml/sax.ts';
import { abrirZip } from '../src/core/convert/zip/ler.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8');
const textoDoArq = (b: Uint8Array): string => dec.decode(b.subarray(0, 3)) === '﻿' ? dec.decode(b) : dec.decode(b);

// Imagem mínima (cabeçalho PNG e IHDR de 2 x 3); os escritores não decodificam, só copiam os bytes.
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
  0, 0, 0, 2, 0, 0, 0, 3, 8, 6, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3]);
const IMG: ImagemDoc = { id: 'abc123', mime: 'image/png', bytes: PNG, largura: 2, altura: 3 };

const cel = (t: string) => ({ blocos: [{ tipo: 'p' as const, trechos: [{ texto: t }] }] });

function amostra(): Bloco[] {
  return [
    { tipo: 'p', papel: 'cabecalho', trechos: [{ texto: 'Cabeçalho do documento' }] },
    { tipo: 'titulo', nivel: 1, trechos: [{ texto: 'Título & <x>' }] },
    { tipo: 'p', trechos: [{ texto: 'Olá "mundo" ' }, { texto: '<tag>', negrito: true }, { texto: ' & açúcar' }] },
    { tipo: 'lista', ordenada: true, itens: [
      { nivel: 0, blocos: [{ tipo: 'p', trechos: [{ texto: 'primeiro' }] }] },
      { nivel: 0, blocos: [{ tipo: 'p', trechos: [{ texto: 'segundo' }] }] },
    ] },
    { tipo: 'tabela', larguras: [100, 100], cabecalho: 0, linhas: [[cel('A'), cel('B')], [cel('1'), cel('2')]] },
    { tipo: 'codigo', texto: 'x = {1 < 2}\n' },
    { tipo: 'imagem', imagem: 'abc123', largura: 40, altura: 60, alt: 'Logo "azul"' },
    { tipo: 'quebra-pagina' },
    { tipo: 'p', papel: 'rodape', trechos: [{ texto: 'Rodapé 1' }] },
    { tipo: 'p', trechos: [{ texto: 'Fim. Link', link: 'https://exemplo.org/a?b=1' }] },
  ];
}

function docFluxo(blocos: Bloco[], imagens: ImagemDoc[] = [], meta: DocModel['meta'] = {}): DocModel {
  const doc = docVazio('fluxo', PAGINA_A4);
  doc.conteudo = { forma: 'fluxo', pagina: PAGINA_A4, blocos };
  for (const i of imagens) doc.imagens.set(i.id, i);
  doc.meta = meta;
  return doc;
}

/** Fake de saída: guarda cada arquivo; falha se dois estiverem abertos ao mesmo tempo. */
interface Arq { nome: string; mime: string; bytes: Uint8Array[]; fechado: boolean }
function fabricaSaida() {
  const arquivos: Arq[] = [];
  let aberto: Arq | null = null;
  const saida: Saida = {
    arquivo(nome: string, mime: string): ArquivoSaida {
      if (aberto) throw new Error(`'${nome}' aberto com '${aberto.nome}' ainda aberto`);
      const a: Arq = { nome, mime, bytes: [], fechado: false };
      arquivos.push(a);
      aberto = a;
      return {
        async escrever(p: Uint8Array): Promise<void> {
          if (aberto !== a) throw new Error('escrita fora da vez');
          const copia = p.slice(0);
          if (p.byteOffset === 0 && p.byteLength === p.buffer.byteLength) {
            structuredClone(p, { transfer: [p.buffer] });   // o nativo move o buffer: aqui ele some do chamador
          }
          a.bytes.push(copia);
        },
        async fechar(): Promise<void> { a.fechado = true; aberto = null; },
      };
    },
  };
  return { saida, arquivos };
}

function juntar(a: Arq): Uint8Array {
  const total = a.bytes.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of a.bytes) { out.set(p, o); o += p.length; }
  return out;
}

function ctxDe(extra: { conferir?: () => void } = {}) {
  return criarCtx({
    nomeBase: 'Relatorio',
    conferir: extra.conferir ?? (() => undefined),
    ceder: async () => undefined,
    progresso: () => undefined,
    imagens: new Map(),
    lerFonte: async () => { throw new Error('sem fonte'); },
  });
}

/** Roda um escritor e devolve os arquivos. Confere que a imagem do modelo continua viva depois. */
async function rodar(escritor: { escrever: (d: DocModel, o: object, c: ReturnType<typeof ctxDe>, s: Saida) => Promise<void> }, doc: DocModel, opcoes: object = {}, ctx = ctxDe()) {
  const { saida, arquivos } = fabricaSaida();
  await escritor.escrever(doc, opcoes, ctx, saida);
  assert.ok(PNG.byteLength === PNG.length && PNG[0] === 0x89, 'o escritor não pode transferir os bytes do modelo');
  return { arquivos, ctx };
}

/** Todos os elementos com este nome, em qualquer profundidade. */
function achar(no: No, nome: string): No[] {
  const saida: No[] = [];
  const andar = (n: No): void => {
    for (const f of n.filhos) if (typeof f !== 'string') {
      if (f.nome === nome) saida.push(f);
      andar(f);
    }
  };
  if (no.nome === nome) saida.push(no);
  andar(no);
  return saida;
}

/** Desfaz o XML do documento tirando o DOCTYPE (o leitor XML da casa recusa DOCTYPE). */
const semDoctype = (s: string): string => s.replace(/^<!DOCTYPE html>\n?/, '');

/** Lê um CSV simples (aspas duplas e aspas dobradas), para conferir o que foi escrito. */
function lerCsv(s: string, sep: string): string[][] {
  const linhas: string[][] = [];
  let campo = '';
  let linha: string[] = [];
  let aspas = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (aspas) {
      if (c === '"') { if (s[i + 1] === '"') { campo += '"'; i++; } else aspas = false; }
      else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === sep) { linha.push(campo); campo = ''; }
    else if (c === '\r') { /* fim de linha CRLF */ }
    else if (c === '\n') { linha.push(campo); linhas.push(linha); linha = []; campo = ''; }
    else campo += c;
  }
  if (campo || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas;
}

/** RTF → texto simples, só para ida e volta (ignora destinos \* e os controles). */
function rtfParaTexto(rtf: string): string {
  const s = rtf.replace(/\{\\\*\\fldinst\{[^}]*\}\}/g, '').replace(/\{\\\*[^{}]*\}/g, '');
  let out = '';
  const re = /\\u(-?\d+)\??|\\([\\{}])|\\(par|line|tab|page)\b ?|\\[a-zA-Z]+-?\d* ?|[{}]|[^\\{}]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m[1] !== undefined) out += String.fromCharCode(Number(m[1]) < 0 ? Number(m[1]) + 65536 : Number(m[1]));
    else if (m[2]) out += m[2];
    else if (m[3] === 'par' || m[3] === 'line') out += '\n';
    else if (m[3] === 'tab') out += '\t';
    else if (m[0].startsWith('\\') || m[0] === '{' || m[0] === '}') continue;
    else out += m[0];
  }
  return out;
}

async function falha(fn: () => unknown, codigo: string): Promise<void> {
  let erro: unknown = null;
  try { await fn(); } catch (e) { erro = e; }
  assert.ok(erro, `esperava ${codigo}`);
  assert.equal(erro instanceof ConvertError ? erro.codigo : 'outro', codigo);
}

(async () => {
  // ───── escape e árvore de listas (comuns) ─────
  await test('escape de texto e de atributo: < & > e aspas no atributo', () => {
    assert.equal(escaparTexto('<&>'), '&lt;&amp;&gt;');
    assert.equal(escaparAtributo('a"<&>'), 'a&quot;&lt;&amp;&gt;');
    assert.equal(escaparTexto('açúcar'), 'açúcar');
  });

  await test('arvoreDeItens: itens mais fundos viram filhos do anterior', () => {
    const p = (t: string): Bloco[] => [{ tipo: 'p', trechos: [{ texto: t }] }];
    const arv = arvoreDeItens([
      { nivel: 0, blocos: p('A') }, { nivel: 1, blocos: p('a1') }, { nivel: 1, blocos: p('a2') },
      { nivel: 0, blocos: p('B') },
    ]);
    assert.equal(arv.length, 2);
    assert.equal(arv[0].filhos.length, 2);
    assert.equal(arv[1].filhos.length, 0);
  });

  // ───── TXT ─────
  await test('TXT: UTF-8 com BOM, acentos preservados, cabeçalho e imagem descartados com aviso', async () => {
    const { arquivos, ctx } = await rodar(txt, docFluxo(amostra(), [IMG]));
    assert.equal(arquivos.length, 1);
    const a = arquivos[0];
    assert.equal(a.nome, 'Relatorio.txt');
    assert.equal(a.mime, 'text/plain');
    const b = juntar(a);
    assert.deepEqual([...b.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    const s = textoDoArq(b);
    assert.ok(s.includes('Olá "mundo" <tag> & açúcar'), 'texto cru, sem escape');
    assert.ok(s.includes('1. primeiro'), 'lista numerada');
    assert.ok(s.includes('A\tB'), 'tabela com tabulação');
    assert.equal(s.split('Cabeçalho do documento').length - 1, 1, 'cabeçalho sai uma vez no TXT (decisão de 11/12/2026)');
    assert.ok(!s.includes('Rodapé 1'), 'rodapé descartado');
    const av = ctx.avisosDoTrabalho().find(x => x.codigo === 'CONTEUDO_NAO_SUPORTADO');
    assert.equal(av?.quantidade, 2, 'um aviso por rodapé e imagem (o cabeçalho agora entra no corpo)');
  });

  // ───── Markdown ─────
  await test('MD: títulos, escape de pontuação, link seguro, tabela GFM e imagem como arquivo irmão antes do texto', async () => {
    const { arquivos } = await rodar(md, docFluxo(amostra(), [IMG]));
    assert.deepEqual(arquivos.map(a => a.nome), ['imagem-1.png', 'Relatorio.md']);
    assert.equal(juntar(arquivos[0]).length, PNG.length, 'imagem completa');
    const s = textoDoArq(juntar(arquivos[1]));
    assert.ok(s.includes('# Título \\& \\<x\\>'), 'título com escape');
    assert.ok(s.includes('Olá "mundo" **\\<tag\\>** \\& açúcar'), 'negrito e escape');
    assert.ok(s.includes('| A | B |\n| --- | --- |\n| 1 | 2 |'), 'tabela GFM');
    assert.ok(s.includes('![Logo "azul"](imagem-1.png)'), 'imagem referenciada');
    assert.ok(s.includes('[Fim. Link](https://exemplo.org/a?b=1)'), 'link');
    assert.equal(s.split('Cabeçalho do documento').length - 1, 1, 'cabeçalho sai uma vez no MD (decisão de 11/12/2026)');
  });

  await test('MD: listas aninhadas com recuo', async () => {
    const p = (t: string): Bloco[] => [{ tipo: 'p', trechos: [{ texto: t }] }];
    const doc = docFluxo([{ tipo: 'lista', ordenada: false, itens: [
      { nivel: 0, blocos: p('A') }, { nivel: 1, blocos: p('a1') }, { nivel: 1, blocos: p('a2') }, { nivel: 0, blocos: p('B') },
    ] }]);
    const { arquivos } = await rodar(md, doc);
    assert.equal(textoDoArq(juntar(arquivos[0])), '- A\n  - a1\n  - a2\n- B\n\n');
  });

  // ───── HTML ─────
  await test('HTML: XML bem formado depois de tirar o DOCTYPE, texto escapado e imagem em data:', async () => {
    const { arquivos } = await rodar(html, docFluxo(amostra(), [IMG]));
    const a = arquivos[0];
    assert.equal(a.nome, 'Relatorio.html');
    const s = textoDoArq(juntar(a));
    assert.ok(s.startsWith('<!DOCTYPE html>'));
    const raiz = lerXml(semDoctype(s));
    assert.ok(raiz, 'lido pelo leitor XML');
    const titulos = achar(raiz, 'title');
    assert.ok(s.includes('<h1>Título &amp; &lt;x&gt;</h1>'), 'título escapado');
    assert.ok(s.includes('Olá "mundo" <strong>&lt;tag&gt;</strong> &amp; açúcar'), 'texto escapado');
    assert.ok(s.includes('alt="Logo &quot;azul&quot;"'), 'atributo alt escapado');
    const b64 = btoa(String.fromCharCode(...PNG));
    assert.ok(s.includes(`src="data:image/png;base64,${b64}"`), 'imagem em data:');
    assert.ok(s.includes('<img'), 'imagem presente');
    assert.ok(s.includes('alt=""') || s.includes('alt="Logo'), 'alt sempre presente');
    assert.equal(titulos.length, 1, 'título único');
    assert.equal(textoDe(titulos[0]), 'Relatorio');
  });

  await test('HTML: sem alt de imagem vira alt vazio, e o texto de um bloco aparece no leitor XML', async () => {
    const doc = docFluxo([{ tipo: 'imagem', imagem: 'abc123', largura: 10, altura: 10 }, { tipo: 'p', trechos: [{ texto: 'ok & <fim>' }] }], [IMG]);
    const { arquivos } = await rodar(html, doc);
    const s = textoDoArq(juntar(arquivos[0]));
    assert.ok(s.includes('alt=""'), 'alt vazio');
    const raiz = lerXml(semDoctype(s));
    assert.ok(textoDe(raiz).includes('ok & <fim>'), 'ida e volta do texto');
  });

  // ───── RTF ─────
  await test('RTF: cabeçalho de arquivo, \\uN para acentos, escape de chaves, ida e volta do texto', async () => {
    const { arquivos } = await rodar(rtf, docFluxo(amostra(), [IMG]));
    const a = arquivos[0];
    assert.equal(a.nome, 'Relatorio.rtf');
    const s = textoDoArq(juntar(a));
    assert.ok(s.startsWith('{\\rtf1'), 'cabeçalho RTF');
    assert.ok(s.includes('a\\u231?'), 'ç em \\uN');
    assert.ok(s.includes('{\\header '), 'cabeçalho mantido no RTF');
    assert.ok(s.includes('{\\footer '), 'rodapé mantido no RTF');
    assert.ok(s.includes('{\\pict\\pngblip'), 'imagem PNG em \\pict');
    const t = rtfParaTexto(s);
    assert.ok(t.includes('Olá "mundo" <tag> & açúcar'), 'ida e volta: ' + t.slice(0, 80));
    assert.ok(t.includes('x = {1 < 2}'), 'código com chaves escapadas');
    assert.ok(t.includes('Fim. Link'), 'link como campo');
  });

  await test('RTF: barra invertida e chaves no texto saem escapadas', async () => {
    const doc = docFluxo([{ tipo: 'p', trechos: [{ texto: 'a\\b{c}' }] }]);
    const { arquivos } = await rodar(rtf, doc);
    const s = textoDoArq(juntar(arquivos[0]));
    assert.ok(s.includes('a\\\\b\\{c\\}'));
    assert.equal(rtfParaTexto(s).includes('a\\b{c}'), true);
  });

  // ───── ODT ─────
  await test('ODT: mimetype primeiro e sem compressão; reconhecido pelo reconhecer(); content.xml bem formado', async () => {
    const { arquivos } = await rodar(odt, docFluxo(amostra(), [IMG]));
    const a = arquivos[0];
    assert.equal(a.nome, 'Relatorio.odt');
    const bytes = juntar(a);
    assert.equal(reconhecer(bytes.subarray(0, 4096), 'Relatorio.odt'), 'odt');
    const zip = abrirZip(bytes);
    assert.equal(zip.entradas[0].nome, 'mimetype');
    assert.equal(zip.entradas[0].metodo, 0, 'mimetype sem compressão');
    assert.equal(dec.decode(zip.ler('mimetype')), 'application/vnd.oasis.opendocument.text');
    const conteudo = dec.decode(zip.ler('content.xml'));
    const raiz = lerXml(conteudo);
    assert.ok(textoDe(raiz).includes('Olá "mundo" ') && textoDe(raiz).includes('<tag> & açúcar'), 'ida e volta do texto');
    assert.ok(conteudo.includes('xlink:href="Pictures/imagem-1.png"'), 'imagem referenciada');
    assert.ok(conteudo.includes('text:outline-level="1"'), 'título com nível');
    const estilos = dec.decode(zip.ler('styles.xml'));
    assert.ok(lerXml(estilos), 'styles.xml bem formado');
    assert.ok(estilos.includes('Cabeçalho do documento'), 'cabeçalho na página-mestra');
    assert.ok(estilos.includes('Rodapé 1'), 'rodapé na página-mestra');
    assert.equal(zip.ler('Pictures/imagem-1.png').length, PNG.length);
    assert.ok(zip.tem('META-INF/manifest.xml'));
  });

  await test('ODT: texto com < & " e dois espaços seguidos vira <text:s/>, e continua bem formado', async () => {
    const doc = docFluxo([{ tipo: 'p', trechos: [{ texto: 'a  b <c> "d" & e' }] }]);
    const { arquivos } = await rodar(odt, doc);
    const zip = abrirZip(juntar(arquivos[0]));
    const conteudo = dec.decode(zip.ler('content.xml'));
    assert.ok(conteudo.includes('a <text:s text:c="1"/>b &lt;c&gt; "d" &amp; e'));
    assert.ok(lerXml(conteudo));
  });

  // ───── EPUB ─────
  await test('EPUB 3: mimetype primeiro e sem compressão; capítulos por título de nível 1; nav.xhtml; XHTML sem DOCTYPE', async () => {
    const blocos: Bloco[] = [
      { tipo: 'p', trechos: [{ texto: 'Introdução & notas' }] },
      { tipo: 'titulo', nivel: 1, trechos: [{ texto: 'Capítulo <1>' }] },
      { tipo: 'p', trechos: [{ texto: 'Texto um.' }] },
      { tipo: 'titulo', nivel: 2, trechos: [{ texto: 'Seção' }] },
      { tipo: 'titulo', nivel: 1, trechos: [{ texto: 'Capítulo 2' }] },
      { tipo: 'imagem', imagem: 'abc123', largura: 20, altura: 30, alt: 'Foto' },
    ];
    const { arquivos } = await rodar(epub, docFluxo(blocos, [IMG], { idioma: 'pt-BR' }));
    const bytes = juntar(arquivos[0]);
    assert.equal(reconhecer(bytes.subarray(0, 4096), 'livro.epub'), 'epub');
    const zip = abrirZip(bytes);
    assert.equal(zip.entradas[0].nome, 'mimetype');
    assert.equal(zip.entradas[0].metodo, 0);
    assert.equal(dec.decode(zip.ler('mimetype')), 'application/epub+zip');
    assert.ok(lerXml(dec.decode(zip.ler('META-INF/container.xml'))));
    const opf = dec.decode(zip.ler('OEBPS/content.opf'));
    assert.ok(lerXml(opf), 'OPF bem formado');
    assert.ok(opf.includes('properties="nav"'));
    assert.ok(opf.includes('media-type="image/png"'));
    const nav = dec.decode(zip.ler('OEBPS/nav.xhtml'));
    assert.ok(nav.includes('epub:type="toc"'));
    assert.equal((nav.match(/<a href=/g) ?? []).length, 3, 'três capítulos');
    const cap1 = dec.decode(zip.ler('OEBPS/capitulo-1.xhtml'));
    const cap2 = dec.decode(zip.ler('OEBPS/capitulo-2.xhtml'));
    const cap3 = dec.decode(zip.ler('OEBPS/capitulo-3.xhtml'));
    for (const c of [cap1, cap2, cap3]) {
      assert.ok(!c.includes('<!DOCTYPE'), 'sem DOCTYPE');
      assert.ok(lerXml(c), 'capítulo bem formado');
    }
    assert.ok(textoDe(lerXml(cap1)).includes('Introdução & notas'));
    assert.ok(textoDe(lerXml(cap2)).includes('Capítulo <1>'));
    assert.ok(cap2.includes('<h2>Seção</h2>'));
    assert.equal(zip.ler('OEBPS/imagens/imagem-1.png').length, PNG.length);
  });

  // ───── CSV ─────
  await test('CSV: BOM, separador ;, texto com fórmula ganha aspas simples, número não ganha', async () => {
    const aba = {
      nome: 'Dados',
      linhas: [
        [{ t: 'texto', v: 'Nome' }, { t: 'texto', v: 'Valor' }],
        [{ t: 'texto', v: '=SOMA(A1)' }, { t: 'numero', v: 1.5 }],
        [{ t: 'texto', v: '-5' }, { t: 'numero', v: -5 }],
        [{ t: 'texto', v: '@x' }, { t: 'texto', v: 'a;b' }],
        [{ t: 'texto', v: '+55 11' }, { t: 'texto', v: '"q"' }],
        [null, { t: 'logico', v: true } as Valor],
      ],
    };
    const doc = docVazio('planilha', PAGINA_A4);
    doc.conteudo = { forma: 'planilha', abas: [aba] };
    const { arquivos } = await rodar(csv, doc);
    assert.equal(arquivos.length, 1);
    assert.equal(arquivos[0].nome, 'Relatorio.csv');
    const b = juntar(arquivos[0]);
    assert.deepEqual([...b.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    const linhas = lerCsv(textoDoArq(b), ';');
    assert.deepEqual(linhas[1], ["'=SOMA(A1)", '1,5']);
    assert.deepEqual(linhas[2], ["'-5", '-5']);
    assert.deepEqual(linhas[3], ["'@x", 'a;b']);
    assert.deepEqual(linhas[4], ["'+55 11", '"q"']);
    assert.deepEqual(linhas[5], ['', 'VERDADEIRO']);
    assert.ok(textoDoArq(b).includes('"a;b"'), 'campo com separador entre aspas');
  });

  await test('CSV: vírgula como separador usa ponto decimal; uma aba por arquivo', async () => {
    const doc = docVazio('planilha', PAGINA_A4);
    doc.conteudo = { forma: 'planilha', abas: [
      { nome: 'Um', linhas: [[{ t: 'numero', v: 2.25 }]] },
      { nome: 'Dois/x', linhas: [[{ t: 'texto', v: 'ok' }]] },
    ] };
    const { arquivos } = await rodar(csv, doc, { separadorCsv: ',' });
    assert.deepEqual(arquivos.map(a => a.nome), ['Relatorio - Um.csv', 'Relatorio - Dois x.csv']);
    assert.equal(textoDoArq(juntar(arquivos[0])), '2.25\r\n');
  });

  await test('CSV com modelo que não é planilha: INTERNO (o orquestrador adapta antes)', async () => {
    await falha(() => rodar(csv, docFluxo([])), 'INTERNO');
  });

  // ───── vazio, cancelamento e forma ─────
  await test('documento vazio não quebra nenhum escritor de texto', async () => {
    for (const e of [txt, md, html, rtf, epub, odt]) {
      const { arquivos } = await rodar(e, docFluxo([]));
      assert.equal(arquivos.length, 1);
    }
  });

  await test('cancelamento no meio: o escritor para com CANCELADO', async () => {
    const cancelar = () => { throw new ConvertError('CANCELADO'); };
    await falha(() => rodar(txt, docFluxo(amostra()), {}, ctxDe({ conferir: cancelar })), 'CANCELADO');
    await falha(() => rodar(odt, docFluxo(amostra()), {}, ctxDe({ conferir: cancelar })), 'CANCELADO');
  });

  await test('forma errada para um escritor de fluxo: INTERNO', async () => {
    const doc = docVazio('planilha', PAGINA_A4);
    doc.conteudo = { forma: 'planilha', abas: [] };
    await falha(() => rodar(txt, doc), 'INTERNO');
  });

  console.log(`\n${passed} ok, ${failed} falhas`);
  process.exit(failed ? 1 : 0);
})();
