// tests/convert-leitores-word.test.ts : leitores Word (C06, Flora). Roda com: node tests/convert-leitores-word.test.ts
// Cobre DOCX, ODT, RTF e DOC (melhor esforço). As amostras são MONTADAS aqui (nada baixado): ZIP com fflate,
// RTF em Latin-1 (= Windows-1252 nas faixas usadas), contêiner CFB escrito à mão e um PNG mínimo.
// Hostis: DOCTYPE, relação/URL externa, arquivo cifrado, profundidade excessiva, \bin fora do arquivo,
// caminho que sai do pacote, fluxo do DOC que aponta para fora do arquivo.
import assert from 'node:assert/strict';
import { zipSync } from 'fflate';
import { ConvertError, ehConvertError } from '../src/core/convert/erros.ts';
import { criarCtx } from '../src/core/convert/ctx.ts';
import type { Bloco, DocModel, ImagemDoc, Leitor } from '../src/core/convert/contrato.ts';
import { leitor as leitorDocx } from '../src/core/convert/leitores/docx.ts';
import { leitor as leitorOdt } from '../src/core/convert/leitores/odt.ts';
import { leitor as leitorRtf } from '../src/core/convert/leitores/rtf.ts';
import { leitor as leitorDoc, abrirCfb } from '../src/core/convert/leitores/doc.ts';
import { cp1252 } from '../src/core/convert/leitores/comum-word.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

const enc = new TextEncoder();
const latin1 = (s: string): Uint8Array => Uint8Array.from(s, c => c.charCodeAt(0) & 0xff);

/** PNG mínimo válido no cabeçalho (IHDR), com IDAT e IEND. Só o necessário para o leitor. */
function pngMinimo(largura: number, altura: number): Uint8Array {
  const partes: number[] = [137, 80, 78, 71, 13, 10, 26, 10];
  const u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
  const bloco = (tipo: string, dados: number[]) => {
    partes.push(...u32(dados.length), ...[...tipo].map(c => c.charCodeAt(0)), ...dados, 0, 0, 0, 0);
  };
  bloco('IHDR', [...u32(largura), ...u32(altura), 8, 2, 0, 0, 0]);
  bloco('IDAT', [0x78, 0x9c, 0x63, 0, 0, 0, 1, 0, 1]);
  bloco('IEND', []);
  return Uint8Array.from(partes);
}
const PNG = pngMinimo(40, 20);
const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');

function ctxDeTeste() {
  const imagens = new Map<string, ImagemDoc>();
  const ctx = criarCtx({ nomeBase: 'teste', conferir() {}, async ceder() {}, progresso() {}, imagens, lerFonte: async () => new Uint8Array(0) });
  return { ctx, imagens };
}

async function lerCom(l: Leitor, bytes: Uint8Array, nome = 'arquivo'): Promise<{ doc: DocModel; avisos: string[] }> {
  const { ctx } = ctxDeTeste();
  const doc = await l.ler(bytes, {}, ctx);
  void nome;
  return { doc, avisos: ctx.avisosDoTrabalho().map(a => a.codigo) };
}

async function erroDe(fn: () => Promise<unknown>): Promise<string> {
  try { await fn(); return 'ok'; }
  catch (e) { return ehConvertError(e) ? e.codigo : `outro: ${(e as Error).message}`; }
}

function blocosDe(doc: DocModel): Bloco[] {
  assert.equal(doc.conteudo.forma, 'fluxo');
  return doc.conteudo.blocos;
}
const textoDoPar = (b: Bloco): string => (b.tipo === 'p' || b.tipo === 'titulo') ? b.trechos.map(t => t.texto).join('') : '';

// ───────── DOCX ─────────
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const DOC_CORPO = `
 <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Capítulo um</w:t></w:r></w:p>
 <w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>Negrito</w:t></w:r><w:r><w:t xml:space="preserve"> normal</w:t></w:r></w:p>
 <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Item A</w:t></w:r></w:p>
 <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Item B</w:t></w:r></w:p>
 <w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="2880"/><w:gridCol w:w="2880"/></w:tblGrid>
  <w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:p><w:r><w:t>Nome</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Valor</w:t></w:r></w:p></w:tc></w:tr>
  <w:tr><w:tc><w:p><w:r><w:t>João</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>10</w:t></w:r></w:p></w:tc></w:tr>
 </w:tbl>
 <w:p><w:r><w:drawing><wp:inline><wp:extent cx="914400" cy="457200"/><wp:docPr id="1" name="Foto" descr="Logotipo"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId5"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>
 <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr>`;
const STYLES = `<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>
 <w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
 <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/></w:rPr></w:style></w:styles>`;
const NUMBERING = `<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
const RELS = (extra = '') => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>${extra}</Relationships>`;

function docx(partes: Record<string, string | Uint8Array>): Uint8Array {
  const entradas: Record<string, Uint8Array> = {};
  for (const [k, v] of Object.entries(partes)) entradas[k] = typeof v === 'string' ? enc.encode(v) : v;
  return zipSync(entradas);
}
const documentoDocx = (corpo: string, cabecalho = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${NS}>`) =>
  `${cabecalho}<w:body>${corpo}</w:body></w:document>`;
const pacoteDocx = (corpo = DOC_CORPO, rels = RELS(), extra: Record<string, string | Uint8Array> = {}) => docx({
  '[Content_Types].xml': '<Types/>',
  'word/document.xml': documentoDocx(corpo),
  'word/styles.xml': STYLES,
  'word/numbering.xml': NUMBERING,
  'word/_rels/document.xml.rels': rels,
  'word/media/image1.png': PNG,
  ...extra,
});

await test('DOCX: título, negrito, alinhamento, lista, tabela e imagem', async () => {
  const { doc, avisos } = await lerCom(leitorDocx, pacoteDocx());
  const b = blocosDe(doc);
  const titulo = b[0];
  assert.equal(titulo.tipo, 'titulo');
  if (titulo.tipo === 'titulo') { assert.equal(titulo.nivel, 1); assert.equal(textoDoPar(titulo), 'Capítulo um'); }
  const p = b[1];
  assert.equal(p.tipo, 'p');
  if (p.tipo === 'p') {
    assert.equal(p.alinhamento, 'centro');
    assert.equal(p.trechos[0].negrito, true);
    assert.equal(p.trechos[1].negrito, undefined);
    assert.equal(textoDoPar(p), 'Negrito normal');
  }
  const lista = b[2];
  assert.equal(lista.tipo, 'lista');
  if (lista.tipo === 'lista') {
    assert.equal(lista.ordenada, true);
    assert.equal(lista.itens.length, 2);
    assert.equal(lista.itens[0].nivel, 0);
    assert.equal(textoDoPar(lista.itens[1].blocos[0]), 'Item B');
  }
  const tab = b.find(x => x.tipo === 'tabela');
  assert.ok(tab && tab.tipo === 'tabela');
  if (tab && tab.tipo === 'tabela') {
    assert.deepEqual(tab.larguras, [144, 144]);
    assert.equal(tab.cabecalho, 1);
    assert.equal(tab.linhas.length, 2);
    assert.equal(textoDoPar(tab.linhas[1][0].blocos[0]), 'João');
  }
  const fig = b.find(x => x.tipo === 'imagem');
  assert.ok(fig && fig.tipo === 'imagem');
  if (fig && fig.tipo === 'imagem') {
    assert.equal(fig.largura, 72);
    assert.equal(fig.altura, 36);
    assert.equal(fig.alt, 'Logotipo');
    assert.ok(doc.imagens.has(fig.imagem));
    assert.equal(doc.imagens.get(fig.imagem)?.mime, 'image/png');
  }
  assert.equal(doc.conteudo.forma === 'fluxo' && Math.round(doc.conteudo.pagina.largura), 595);
  assert.deepEqual(avisos, []);
});

await test('DOCX: DOCTYPE recusado (XXE e bilhão de risadas)', async () => {
  const doc = documentoDocx(DOC_CORPO, `<?xml version="1.0"?><!DOCTYPE w:document [<!ENTITY x "y">]><w:document ${NS}>`);
  assert.equal(await erroDe(() => leitorDocx.ler(docx({ 'word/document.xml': doc }), {}, ctxDeTeste().ctx)), 'INVALIDO');
});

await test('DOCX: relação externa de imagem é ignorada (URL não é buscada)', async () => {
  const corpo = `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="914400" cy="914400"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId7"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p><w:p><w:r><w:t>Depois</w:t></w:r></w:p>`;
  const rels = RELS('<Relationship Id="rId7" Type="image" Target="https://exemplo.invalid/x.png" TargetMode="External"/>');
  const { doc, avisos } = await lerCom(leitorDocx, docx({ 'word/document.xml': documentoDocx(corpo), 'word/_rels/document.xml.rels': rels }));
  const b = blocosDe(doc);
  assert.equal(b.some(x => x.tipo === 'imagem'), false);
  assert.equal(textoDoPar(b[b.length - 1]), 'Depois');
  assert.ok(avisos.includes('RECURSO_EXTERNO_IGNORADO'));
});

await test('DOCX: alvo que sai do pacote não é aberto (vira aviso)', async () => {
  const rels = RELS().replace('media/image1.png', '../../../etc/passwd');
  const { doc, avisos } = await lerCom(leitorDocx, pacoteDocx(DOC_CORPO, rels));
  assert.equal(blocosDe(doc).some(x => x.tipo === 'imagem'), false);
  assert.ok(avisos.includes('RECURSO_EXTERNO_IGNORADO'));
});

await test('DOCX: sem word/document.xml é INVALIDO; profundidade 300 é recusada', async () => {
  assert.equal(await erroDe(() => leitorDocx.ler(docx({ 'outro.xml': '<a/>' }), {}, ctxDeTeste().ctx)), 'INVALIDO');
  const fundo = '<x>'.repeat(300) + '</x>'.repeat(300);
  assert.equal(await erroDe(() => leitorDocx.ler(docx({ 'word/document.xml': documentoDocx(fundo) }), {}, ctxDeTeste().ctx)), 'INVALIDO');
});

await test('DOCX: linha com colunas demais é cortada com TABELA_INCERTA (sem explodir a memória)', async () => {
  const celulas = '<w:tc><w:tcPr><w:gridSpan w:val="1000"/></w:tcPr><w:p><w:r><w:t>x</w:t></w:r></w:p></w:tc>'.repeat(5000);
  const corpo = `<w:tbl><w:tblGrid><w:gridCol w:w="100"/></w:tblGrid><w:tr>${celulas}</w:tr></w:tbl>`;
  const { doc, avisos } = await lerCom(leitorDocx, docx({ 'word/document.xml': documentoDocx(corpo) }));
  const tab = blocosDe(doc)[0];
  assert.ok(tab.tipo === 'tabela');
  if (tab.tipo === 'tabela') assert.equal(tab.linhas[0].length, 1);
  assert.ok(avisos.includes('TABELA_INCERTA'));
});

await test('DOCX: entrada com ".." no nome é recusada pelo ZIP', async () => {
  const bytes = zipSync({ '../fora.xml': enc.encode('<a/>') });
  assert.equal(await erroDe(() => leitorDocx.ler(bytes, {}, ctxDeTeste().ctx)), 'INVALIDO');
});

await test('DOCX: reconhece pelo nome e pela assinatura PK', () => {
  assert.equal(leitorDocx.reconhece(Uint8Array.from([0x50, 0x4b, 3, 4]), 'Carta.DOCX'), true);
  assert.equal(leitorDocx.reconhece(Uint8Array.from([0x50, 0x4b, 3, 4]), 'Carta.odt'), false);
});

// ───────── ODT ─────────
const ODT_NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0"';
const CONTEUDO_ODT = `<?xml version="1.0" encoding="UTF-8"?>
<office:document-content ${ODT_NS}>
 <office:automatic-styles>
  <style:style style:name="T1" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style>
  <style:style style:name="P1" style:family="paragraph"><style:paragraph-properties fo:text-align="center"/></style:style>
  <style:style style:name="TabCol" style:family="table-column"><style:table-column-properties style:column-width="2cm"/></style:style>
  <style:style style:name="Cel" style:family="table-cell"><style:table-cell-properties fo:background-color="#ffff00"/></style:style>
  <text:list-style style:name="L1"><text:list-level-style-number text:level="1"/></text:list-style>
  <text:list-style style:name="L2"><text:list-level-style-bullet text:level="1"/></text:list-style>
 </office:automatic-styles>
 <office:body><office:text>
  <text:h text:outline-level="2">Seção</text:h>
  <text:p text:style-name="P1">Centro <text:span text:style-name="T1">forte</text:span> fim<text:s text:c="2"/>x<text:tab/>y</text:p>
  <text:list text:style-name="L2"><text:list-item><text:p>Um</text:p><text:list><text:list-item><text:p>Dois</text:p></text:list-item></text:list></text:list-item><text:list-item><text:p>Tres</text:p></text:list-item></text:list>
  <table:table table:name="T"><table:table-column table:style-name="TabCol" table:number-columns-repeated="2"/>
   <table:table-row><table:table-cell table:style-name="Cel"><text:p>a</text:p></table:table-cell><table:table-cell><text:p>b</text:p></table:table-cell></table:table-row>
  </table:table>
  <text:p><draw:frame svg:width="2cm" svg:height="1cm"><draw:image xlink:href="Pictures/img.png"/></draw:frame></text:p>
  <text:p><draw:frame svg:width="1cm" svg:height="1cm"><draw:image xlink:href="https://exemplo.invalid/a.png"/></draw:frame></text:p>
 </office:text></office:body>
</office:document-content>`;
const MANIFESTO = `<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/></manifest:manifest>`;
function odt(partes: Record<string, string | Uint8Array>): Uint8Array {
  const entradas: Record<string, Uint8Array> = {};
  for (const [k, v] of Object.entries(partes)) entradas[k] = typeof v === 'string' ? enc.encode(v) : v;
  return zipSync(entradas, { level: 0 });
}
const pacoteOdt = (conteudo = CONTEUDO_ODT, extra: Record<string, string | Uint8Array> = {}) => odt({
  mimetype: 'application/vnd.oasis.opendocument.text',
  'content.xml': conteudo,
  'META-INF/manifest.xml': MANIFESTO,
  'Pictures/img.png': PNG,
  ...extra,
});

await test('ODT: título, estilos de texto, espaços, lista aninhada, tabela e imagem', async () => {
  const { doc, avisos } = await lerCom(leitorOdt, pacoteOdt());
  const b = blocosDe(doc);
  const t = b[0];
  assert.equal(t.tipo, 'titulo');
  if (t.tipo === 'titulo') { assert.equal(t.nivel, 2); assert.equal(textoDoPar(t), 'Seção'); }
  const p = b[1];
  assert.equal(p.tipo, 'p');
  if (p.tipo === 'p') {
    assert.equal(p.alinhamento, 'centro');
    assert.equal(p.trechos.find(x => x.texto === 'forte')?.negrito, true);
    assert.equal(textoDoPar(p), 'Centro forte fim  x\ty');
  }
  const lista = b[2];
  assert.equal(lista.tipo, 'lista');
  if (lista.tipo === 'lista') {
    assert.equal(lista.ordenada, false);
    assert.deepEqual(lista.itens.map(i => i.nivel), [0, 1, 0]);
    assert.equal(textoDoPar(lista.itens[1].blocos[0]), 'Dois');
  }
  const tab = b.find(x => x.tipo === 'tabela');
  assert.ok(tab && tab.tipo === 'tabela');
  if (tab && tab.tipo === 'tabela') {
    assert.equal(Math.round(tab.larguras[0] * 10), 567);
    assert.equal(tab.linhas[0][0].fundo?.[0], 1);
    assert.equal(tab.linhas[0].length, 2);
  }
  const fig = b.find(x => x.tipo === 'imagem');
  assert.ok(fig && fig.tipo === 'imagem');
  if (fig && fig.tipo === 'imagem') assert.equal(Math.round(fig.largura * 10), 567);
  assert.ok(avisos.includes('RECURSO_EXTERNO_IGNORADO'));
  assert.equal(b.filter(x => x.tipo === 'imagem').length, 1);
});

await test('ODT: cifrado (manifesto com encryption-data) é PROTEGIDO', async () => {
  const man = MANIFESTO.replace('</manifest:file-entry>', '').replace('/>', '><manifest:encryption-data/></manifest:file-entry>');
  assert.equal(await erroDe(() => leitorOdt.ler(pacoteOdt(CONTEUDO_ODT, { 'META-INF/manifest.xml': man }), {}, ctxDeTeste().ctx)), 'PROTEGIDO');
});

await test('ODT: DOCTYPE recusado; mimetype de planilha recusado', async () => {
  const comDoctype = CONTEUDO_ODT.replace('<office:document-content', '<!DOCTYPE office:document-content [<!ENTITY a "b">]><office:document-content');
  assert.equal(await erroDe(() => leitorOdt.ler(pacoteOdt(comDoctype), {}, ctxDeTeste().ctx)), 'INVALIDO');
  const planilha = odt({ mimetype: 'application/vnd.oasis.opendocument.spreadsheet', 'content.xml': CONTEUDO_ODT });
  assert.equal(await erroDe(() => leitorOdt.ler(planilha, {}, ctxDeTeste().ctx)), 'INVALIDO');
});

// ───────── RTF ─────────
const RTF_ESTILOS = `{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0 Arial;}{\\f1 Times;}}{\\colortbl;\\red255\\green0\\blue0;}
\\paperw11906\\paperh16838\\margl1134\\margr1134\\margt1134\\margb1134
\\pard\\qc\\b Título\\b0\\par
\\pard Texto \\i it\\i0{} e \\ul sub\\ulnone\\fs28 grande\\par
\\pard\\cf1 Vermelho\\cf0\\par
\\pard Caf\\'e9 \\u233?\\u8212?fim\\par
}`;

await test('RTF: alinhamento, negrito, itálico, sublinhado, tamanho, cor e Windows-1252', async () => {
  const { doc } = await lerCom(leitorRtf, latin1(RTF_ESTILOS));
  const b = blocosDe(doc);
  assert.equal(b.length, 4);
  const p0 = b[0];
  assert.equal(p0.tipo === 'p' && p0.alinhamento, 'centro');
  assert.equal(p0.tipo === 'p' && p0.trechos[0].negrito, true);
  const p1 = b[1];
  assert.equal(p1.tipo === 'p' && p1.trechos.find(x => x.texto === 'it')?.italico, true);
  assert.equal(p1.tipo === 'p' && p1.trechos.find(x => x.texto === 'sub')?.sublinhado, true);
  assert.equal(p1.tipo === 'p' && p1.trechos.find(x => x.texto === 'grande')?.tamanho, 14);
  const p2 = b[2];
  assert.deepEqual(p2.tipo === 'p' && p2.trechos[0].cor, [1, 0, 0]);
  assert.equal(textoDoPar(b[3]), 'Café é—fim');
  assert.equal(doc.conteudo.forma === 'fluxo' && Math.round(doc.conteudo.pagina.largura), 595);
});

await test('RTF: folha de estilos dá título ao \\s1 (heading 1)', async () => {
  const rtf = latin1('{\\rtf1{\\stylesheet{\\s0 Normal;}{\\s1 heading 1;}}\\pard\\s1 Título\\par\\pard\\s0 Corpo\\par}');
  const b = blocosDe((await lerCom(leitorRtf, rtf)).doc);
  assert.equal(b[0].tipo, 'titulo');
  if (b[0].tipo === 'titulo') assert.equal(b[0].nivel, 1);
  assert.equal(b[1].tipo, 'p');
});

await test('RTF: tabela com \\cellx, \\intbl, \\cell e \\row; parágrafo depois da tabela', async () => {
  const rtf = latin1('{\\rtf1\n\\trowd\\cellx2000\\cellx4000\\intbl A\\cell B\\cell\\row\n\\trowd\\cellx2000\\cellx4000\\intbl C\\cell D\\cell\\row\n\\pard Depois\\par\n}');
  const b = blocosDe((await lerCom(leitorRtf, rtf)).doc);
  assert.equal(b[0].tipo, 'tabela');
  if (b[0].tipo === 'tabela') {
    assert.deepEqual(b[0].larguras, [100, 100]);
    assert.equal(b[0].linhas.length, 2);
    assert.equal(textoDoPar(b[0].linhas[1][1].blocos[0]), 'D');
  }
  assert.equal(textoDoPar(b[1]), 'Depois');
});

await test('RTF: imagem \\pict PNG vira figura depois do parágrafo', async () => {
  const rtf = latin1(`{\\rtf1 Antes {\\pict\\pngblip\\picwgoal1440\\pichgoal720 ${hex(PNG)}}Depois\\par}`);
  const { doc } = await lerCom(leitorRtf, rtf);
  const b = blocosDe(doc);
  assert.equal(textoDoPar(b[0]), 'Antes Depois');
  const fig = b[1];
  assert.equal(fig.tipo, 'imagem');
  if (fig.tipo === 'imagem') { assert.equal(fig.largura, 72); assert.equal(fig.altura, 36); assert.ok(doc.imagens.has(fig.imagem)); }
});

await test('RTF: \\*, \\fonttbl e \\bin não entram no texto; \\bin fora do arquivo é INVALIDO', async () => {
  const rtf = latin1('{\\rtf1{\\fonttbl{\\f0 Cabelo;}}{\\*\\generator Word;}Texto{\\*\\fldinst oculto}\\par}');
  assert.equal(textoDoPar(blocosDe((await lerCom(leitorRtf, rtf)).doc)[0]), 'Texto');
  assert.equal(await erroDe(() => leitorRtf.ler(latin1('{\\rtf1 \\bin999999 x}'), {}, ctxDeTeste().ctx)), 'INVALIDO');
});

await test('RTF: \\pict aninhado não reserva memória por nível e gera no máximo uma figura', async () => {
  const cauda = hex(PNG).repeat(200);
  const rtf = latin1(`{\\rtf1 A{\\pict\\pngblip {\\pict\\pngblip {\\pict\\pngblip {\\pict\\pngblip ${cauda}}}}}B\\par}`);
  const { doc } = await lerCom(leitorRtf, rtf);
  const figs = blocosDe(doc).filter(x => x.tipo === 'imagem');
  assert.ok(figs.length <= 1);
});

await test('RTF: não começa com {\\rtf é INVALIDO; 300 níveis de grupo são recusados', async () => {
  assert.equal(await erroDe(() => leitorRtf.ler(latin1('texto qualquer'), {}, ctxDeTeste().ctx)), 'INVALIDO');
  const fundo = '{\\rtf1' + '{'.repeat(300) + '}'.repeat(300) + '}';
  assert.equal(await erroDe(() => leitorRtf.ler(latin1(fundo), {}, ctxDeTeste().ctx)), 'INVALIDO');
});

// ───────── DOC (CFB montado à mão) ─────────
const FIM = 0xfffffffe, LIVRE = 0xffffffff;
/** Monta um contêiner CFB v3 (setor 512) com fluxos de pelo menos 4 096 bytes (cadeia regular, sem mini FAT). */
function criarCfb(fluxos: { nome: string; dados: Uint8Array }[]): Uint8Array {
  const T = 512;
  let prox = 2;
  const cadeias: number[][] = [];
  for (const f of fluxos) {
    const n = Math.ceil(f.dados.length / T);
    const ids: number[] = [];
    for (let k = 0; k < n; k++) ids.push(prox++);
    cadeias.push(ids);
  }
  const fat = new Uint32Array(128).fill(LIVRE);
  fat[0] = 0xfffffffd; fat[1] = FIM;
  cadeias.forEach(ids => ids.forEach((s, k) => { fat[s] = k + 1 < ids.length ? ids[k + 1] : FIM; }));
  const out = new Uint8Array(512 + prox * T);
  const dv = new DataView(out.buffer);
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  dv.setUint16(0x1a, 3, true); dv.setUint16(0x1c, 0xfffe, true); dv.setUint16(0x1e, 9, true); dv.setUint16(0x20, 6, true);
  dv.setUint32(0x2c, 1, true); dv.setUint32(0x30, 1, true); dv.setUint32(0x38, 4096, true);
  dv.setUint32(0x3c, FIM, true); dv.setUint32(0x44, FIM, true);
  for (let k = 0; k < 109; k++) dv.setUint32(0x4c + 4 * k, k === 0 ? 0 : LIVRE, true);
  for (let i = 0; i < 128; i++) dv.setUint32(512 + 4 * i, fat[i], true);
  const entradas = [{ nome: 'Root Entry', tipo: 5, ini: FIM, tam: 0 }, ...fluxos.map((f, k) => ({ nome: f.nome, tipo: 2, ini: cadeias[k][0] ?? FIM, tam: f.dados.length }))];
  entradas.forEach((e, idx) => {
    const o = 1024 + 128 * idx;
    for (let c = 0; c < e.nome.length; c++) dv.setUint16(o + 2 * c, e.nome.charCodeAt(c), true);
    dv.setUint16(o + 64, (e.nome.length + 1) * 2, true);
    out[o + 66] = e.tipo; out[o + 67] = 1;
    dv.setUint32(o + 68, LIVRE, true); dv.setUint32(o + 72, LIVRE, true); dv.setUint32(o + 76, LIVRE, true);
    dv.setUint32(o + 116, e.ini, true); dv.setUint32(o + 120, e.tam, true);
  });
  fluxos.forEach((f, k) => cadeias[k].forEach((s, j) => out.set(f.dados.subarray(j * T, (j + 1) * T), (s + 1) * T)));
  return out;
}

/** WordDocument + 0Table com um piece ANSI (cp1252, comprimido) e um UTF-16 (com um campo). */
function docDeTeste(flags = 0, fcUnicode = 0x900): Uint8Array {
  const wd = new Uint8Array(4608);
  const dvw = new DataView(wd.buffer);
  dvw.setUint16(0, 0xa5ec, true); dvw.setUint16(0x0a, flags, true);
  const ansi = latin1('Olá mundo\r');
  wd.set(ansi, 0x800);
  const uni = 'Ação\r\x13 HYPERLINK\x14Link\x15\r';
  if (fcUnicode + 2 * uni.length <= wd.length) for (let i = 0; i < uni.length; i++) dvw.setUint16(fcUnicode + 2 * i, uni.charCodeAt(i), true);
  const tab = new Uint8Array(4096);
  const dvt = new DataView(tab.buffer);
  const n = 2;
  const cps = [0, ansi.length, ansi.length + uni.length];
  tab[0] = 0x02;
  dvt.setUint32(1, 4 * (n + 1) + 8 * n, true);
  let o = 5;
  for (const c of cps) { dvt.setUint32(o, c, true); o += 4; }
  dvt.setUint16(o, 0, true); dvt.setUint32(o + 2, (0x800 * 2) | 0x40000000, true); o += 8;
  dvt.setUint16(o, 0, true); dvt.setUint32(o + 2, fcUnicode, true);
  dvw.setUint32(0x1a2, 0, true);
  dvw.setUint32(0x1a6, 5 + 4 * (n + 1) + 8 * n, true);
  return criarCfbComTabela(wd, tab, flags);
}
function criarCfbComTabela(wd: Uint8Array, tab: Uint8Array, flags: number): Uint8Array {
  void flags;
  return criarCfb([{ nome: 'WordDocument', dados: wd }, { nome: '0Table', dados: tab }]);
}

/** Tabela de peças com `n` peças de 100 caracteres, todas apontando para a mesma região do fluxo. */
function docComPecasRepetidas(n: number): Uint8Array {
  const wd = new Uint8Array(4608);
  new DataView(wd.buffer).setUint16(0, 0xa5ec, true);
  wd.fill(0x41, 0x800, 0x800 + 100);
  const lcb = 4 * (n + 1) + 8 * n;
  const tab = new Uint8Array(Math.ceil((5 + lcb) / 4096) * 4096);
  const dvt = new DataView(tab.buffer);
  tab[0] = 0x02;
  dvt.setUint32(1, lcb, true);
  for (let i = 0; i <= n; i++) dvt.setUint32(5 + 4 * i, i * 100, true);
  for (let i = 0; i < n; i++) {
    const o = 5 + 4 * (n + 1) + 8 * i;
    dvt.setUint32(o + 2, (0x800 * 2) | 0x40000000, true);
  }
  const dvw = new DataView(wd.buffer);
  dvw.setUint32(0x1a2, 0, true);
  dvw.setUint32(0x1a6, 5 + lcb, true);
  return criarCfb([{ nome: 'WordDocument', dados: wd }, { nome: '0Table', dados: tab }]);
}

await test('DOC: 1000 peças repetidas sobre a mesma região são recusadas (soma passa do fluxo)', async () => {
  assert.equal(await erroDe(() => leitorDoc.ler(docComPecasRepetidas(1000), {}, ctxDeTeste().ctx)), 'INVALIDO');
});

await test('DOCX cifrado: OLE com EncryptionInfo é PROTEGIDO; OLE sem ele (arquivo trocado de nome) é INVALIDO', async () => {
  const comCifra = criarCfb([{ nome: 'EncryptionInfo', dados: new Uint8Array(4096) }, { nome: 'EncryptedPackage', dados: new Uint8Array(4096) }]);
  assert.equal(await erroDe(() => leitorDocx.ler(comCifra, {}, ctxDeTeste().ctx)), 'PROTEGIDO');
  const soDoc = criarCfb([{ nome: 'WordDocument', dados: new Uint8Array(4096) }]);
  assert.equal(await erroDe(() => leitorDocx.ler(soDoc, {}, ctxDeTeste().ctx)), 'INVALIDO');
});

await test('DOC: texto por piece table (ANSI e UTF-16), parágrafos e campo mostra só o resultado', async () => {
  const { doc, avisos } = await lerCom(leitorDoc, docDeTeste());
  const b = blocosDe(doc);
  assert.deepEqual(b.map(textoDoPar), ['Olá mundo', 'Ação', 'Link']);
  assert.deepEqual(avisos, []);
});

await test('DOC: cifrado (bit fEncrypted) é PROTEGIDO; sem CFB é INVALIDO', async () => {
  assert.equal(await erroDe(() => leitorDoc.ler(docDeTeste(0x0100), {}, ctxDeTeste().ctx)), 'PROTEGIDO');
  assert.equal(await erroDe(() => leitorDoc.ler(new Uint8Array(600), {}, ctxDeTeste().ctx)), 'INVALIDO');
});

await test('DOC: peça que aponta para fora do fluxo é INVALIDO (nunca lê além do arquivo)', async () => {
  assert.equal(await erroDe(() => leitorDoc.ler(docDeTeste(0, 0xfff00), {}, ctxDeTeste().ctx)), 'INVALIDO');
});

await test('DOC: abrirCfb devolve fluxo ausente como undefined', () => {
  const cfb = abrirCfb(criarCfb([{ nome: 'WordDocument', dados: new Uint8Array(4096) }]));
  assert.equal(cfb.fluxo('0Table'), undefined);
  assert.equal(cfb.fluxo('WordDocument')?.length, 4096);
});

// ───────── auxiliares ─────────
await test('comum: cp1252 converte 0x80-0x9F e preserva Latin-1', () => {
  assert.equal(cp1252(0x80), '€');
  assert.equal(cp1252(0x97), '—');
  assert.equal(cp1252(0xe9), 'é');
});

console.log(`\n${passed} ok, ${failed} falharam`);
process.exitCode = failed ? 1 : 0;
