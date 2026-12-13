// tests/convert-matriz.test.ts : MATRIZ de conversões (C15, Teo). Roda com: node tests/convert-matriz.test.ts
// Cada par ENTRADA → SAÍDA que o registro declara (formatosDeSaida: LEITORES/FONTES × ESCRITORES × SAIDAS.aceita)
// é convertido de ponta a ponta pela API pública `converter` (index.ts), com o núcleo de verdade (criarNucleo +
// depsDoWorker) num Worker falso em memória. As amostras são GERADAS aqui (tests/convert-amostras.ts; as que saem de
// outra conversão, como DOCX a partir de MD, usam a própria API).
// Status por par:
//   ✅ converte, e a saída confere (assinatura, estrutura e o marcador "ração" no texto, quando a entrada tem texto)
//   ⚠️ passa com ressalva: aviso do conversor, ou decodificador de TESTE (gif, bmp, webp: pixels constantes)
//   ○  não verificável no node: canvas/createImageBitmap ou ponte nativa (HEIC, SVG, páginas em imagem); no aparelho
//   ❌ falha: vira `bugAberto` (tests/strict.ts, ids M-<entrada>-<saída>) e item no quadro
// Saída por linha: MATRIZ|entrada|saída|status|motivo|ms|pico. TEMPO|... no caso grande (medido com tests/tempo.ts).
import './convert-node.ts';   // ganchos do node: ANTES dos imports que carregam pdf-lib (ver convert-node.ts)
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'fflate';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as XLSX from 'xlsx';
import { FORMATOS_ENTRADA, formatosDeSaida, ENTRADAS, SAIDAS, planoDoPdf } from '../src/core/convert/formatos.ts';
import { LEITORES, FONTES_DE_PAGINAS, ESCRITORES } from '../src/core/convert/registro.ts';
import { podeAdaptar } from '../src/core/convert/adaptar.ts';
import { montarTiff } from '../src/core/convert/escritores/tiff.ts';
import { codificarPng } from '../src/core/convert/pdf/extrair.ts';
import type { FormatoEntrada, FormatoSaida } from '../src/core/convert/contrato.ts';
import { converterNoNode, type SaidaMemoria, type Executado } from './convert-ajuda.ts';
import { docMinimo, jpegComDimensoes, webpVp8l, bmpMinimo, gifMinimo, heicMinimo, usarDecodificadorDeTeste } from './convert-amostras.ts';
import { criarStrict } from './strict.ts';
import { medir, dentroDoLimite, explica } from './tempo.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}
const strict = criarStrict();
const enc = new TextEncoder();
const ascii = (b: Uint8Array, de = 0, ate = 16) => { let s = ''; for (let i = de; i < Math.min(ate, b.length); i++) s += String.fromCharCode(b[i]); return s; };
const comeca = (b: Uint8Array, sig: number[]) => sig.every((v, i) => b[i] === v);

usarDecodificadorDeTeste(true);   // gif, bmp e webp: pixels constantes do tamanho do cabeçalho (ver convert-amostras.ts)

// ───────── amostras ─────────
interface Amostra { nome: string; bytes: Uint8Array }
// O marcador "ração" (ç e ã) tem que sobreviver a cada conversão de texto: pega perda de texto e mojibake.
const TEXTO = 'Título de teste\n\nParágrafo com acentos: ação, coração e canção.\n- item 1\n- item 2\n';
const MD = '# Título de teste\n\nParágrafo com **negrito**: ação, coração e canção.\n\n- item 1\n- item 2\n\n| A | B |\n|---|---|\n| 1 | 2 |\n';
const CSV = 'Item;Quantidade;Valor\nCaneta;10;1.234,56\nCoração;3;2,50\n';
const RTF = '{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0 Arial;}}\\f0\\fs24 Titulo de teste\\par Parágrafo: ação, cora\\\'e7\\\'e3o.\\par}';
const HTML = '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Teste</title></head><body><h1>Título de teste</h1><p>Parágrafo com ação e coração.</p><ul><li>um</li><li>dois</li></ul></body></html>';

/** PDF pequeno com acentos e um retângulo (pdf-lib, carregado sob demanda: ver convert-node.ts). */
async function pdfPequeno(): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  const pagina = doc.addPage([595.28, 841.89]);
  const fonte = await doc.embedFont(StandardFonts.Helvetica);
  pagina.drawText('Relatório de teste em PDF', { x: 72, y: 760, size: 18, font: fonte });
  pagina.drawText('Parágrafo com acentos: ação e coração.', { x: 72, y: 730, size: 11, font: fonte });
  pagina.drawRectangle({ x: 72, y: 600, width: 200, height: 80, borderColor: rgb(0, 0, 0), borderWidth: 1 });
  return doc.save();
}

const cache = new Map<FormatoEntrada, Promise<Amostra | { falta: string }>>();
function amostra(de: FormatoEntrada): Promise<Amostra | { falta: string }> {
  if (!cache.has(de)) cache.set(de, montarAmostra(de));
  return cache.get(de)!;
}
async function via(origem: Amostra, para: FormatoSaida, nome: string): Promise<Amostra | { falta: string }> {
  const r = await converterNoNode({ entradas: [origem], para });
  if (r.erro || r.arquivos.length === 0) return { falta: `amostra: ${origem.nome} → ${para} falhou (${r.erro?.codigo ?? 'sem arquivo'})` };
  return { nome, bytes: r.arquivos[0].bytes };
}
async function montarAmostra(de: FormatoEntrada): Promise<Amostra | { falta: string }> {
  const sem = (nome: string, bytes: Uint8Array): Amostra => ({ nome, bytes });
  const pixels = (n: number, c: number) => { const p = new Uint8Array(n * n * 3); p.forEach((_, i) => { p[i] = ((i * c) & 255); }); return p; };
  switch (de) {
    case 'txt': return sem('amostra.txt', enc.encode(TEXTO));
    case 'md': return sem('amostra.md', enc.encode(MD));
    case 'html': return sem('amostra.html', enc.encode(HTML));
    case 'rtf': return sem('amostra.rtf', enc.encode(RTF));
    case 'csv': return sem('amostra.csv', enc.encode(CSV));
    case 'svg': return sem('amostra.svg', enc.encode('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="red"/><text x="10" y="50">Teste</text></svg>'));
    case 'png': return sem('amostra.png', codificarPng(4, 4, 3, pixels(4, 37)));
    case 'jpg': return sem('amostra.jpg', jpegComDimensoes(4, 4));
    case 'webp': return sem('amostra.webp', webpVp8l(4, 4));
    case 'gif': return sem('amostra.gif', gifMinimo());
    case 'bmp': return sem('amostra.bmp', bmpMinimo());
    case 'tiff': return sem('amostra.tif', await montarTiff([{ largura: 4, altura: 4, rgb: pixels(4, 37) }]));
    case 'heic': return sem('amostra.heic', heicMinimo());
    case 'pdf': return sem('amostra.pdf', await pdfPequeno());
    case 'doc': return sem('amostra.doc', docMinimo());
    case 'docx': return via(await amostra('md') as Amostra, 'docx', 'amostra.docx');
    case 'odt': return via(await amostra('md') as Amostra, 'odt', 'amostra.odt');
    case 'epub': return via(await amostra('md') as Amostra, 'epub', 'amostra.epub');
    case 'xlsx': return via(await amostra('csv') as Amostra, 'xlsx', 'amostra.xlsx');
    case 'ods': return via(await amostra('csv') as Amostra, 'ods', 'amostra.ods');
    case 'xls': return via(await amostra('csv') as Amostra, 'xls', 'amostra.xls');
    case 'pptx': return via(await amostra('png') as Amostra, 'pptx', 'amostra.pptx');
    case 'odp': return via(await amostra('png') as Amostra, 'odp', 'amostra.odp');
    default: return { falta: `sem gerador para ${de}` };
  }
}

// ───────── validação da saída ─────────
const ZIP_FORMATOS: Partial<Record<FormatoSaida, { mimetype?: string; arquivo: string }>> = {
  docx: { arquivo: 'word/document.xml' },
  odt: { mimetype: 'application/vnd.oasis.opendocument.text', arquivo: 'content.xml' },
  ods: { mimetype: 'application/vnd.oasis.opendocument.spreadsheet', arquivo: 'content.xml' },
  odp: { mimetype: 'application/vnd.oasis.opendocument.presentation', arquivo: 'content.xml' },
  epub: { mimetype: 'application/epub+zip', arquivo: 'META-INF/container.xml' },
  xlsx: { arquivo: 'xl/workbook.xml' },
  pptx: { arquivo: 'ppt/presentation.xml' },
};
function validar(para: FormatoSaida, a: SaidaMemoria): string | null {
  const b = a.bytes;
  if (b.length < 8) return `${a.nome} com ${b.length} byte(s)`;
  const zip = ZIP_FORMATOS[para];
  if (zip) {
    if (!comeca(b, [0x50, 0x4b, 0x03, 0x04])) return 'sem assinatura ZIP';
    let entradas: Record<string, Uint8Array>;
    try { entradas = unzipSync(b); } catch { return 'ZIP que não abre'; }
    if (zip.mimetype) {
      if (Object.keys(entradas)[0] !== 'mimetype') return 'mimetype não é a primeira entrada';
      if ((b[8] | (b[9] << 8)) !== 0) return 'mimetype comprimido (ODF/EPUB exigem sem compressão)';
      if (strFromU8(entradas.mimetype) !== zip.mimetype) return `mimetype diferente de ${zip.mimetype}`;
    }
    if (!entradas[zip.arquivo]) return `falta ${zip.arquivo}`;
    return null;
  }
  switch (para) {
    case 'pdf': return ascii(b, 0, 5) === '%PDF-' && ascii(b, Math.max(0, b.length - 64), b.length).includes('%%EOF') ? null : 'PDF sem cabeçalho ou %%EOF';
    case 'xls': return comeca(b, [0xd0, 0xcf, 0x11, 0xe0]) ? null : 'sem assinatura OLE';
    case 'jpg': return comeca(b, [0xff, 0xd8, 0xff]) ? null : 'sem assinatura JPEG';
    case 'png': return comeca(b, [0x89, 0x50, 0x4e, 0x47]) ? null : 'sem assinatura PNG';
    case 'webp': return ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP' ? null : 'sem cabeçalho WEBP';
    case 'tiff': return comeca(b, [0x49, 0x49, 0x2a, 0]) || comeca(b, [0x4d, 0x4d, 0, 0x2a]) ? null : 'sem cabeçalho TIFF';
    case 'rtf': return ascii(b, 0, 5) === '{\\rtf' ? null : 'RTF sem {\\rtf';
    case 'html': return /<html[\s>]/i.test(strFromU8(b)) ? null : 'HTML sem <html>';
    case 'md': case 'txt': case 'csv': {
      const s = strFromU8(b);
      return s.length > 0 && !s.includes('\u0000') ? null : 'texto vazio ou com NUL';
    }
    default: return null;
  }
}

// ───────── marcador: o texto da entrada tem que sair na saída ("ração" sobrevive; o DOC usa "mundo") ─────────
const MARCA: Partial<Record<FormatoEntrada, string>> = { txt: 'ração', md: 'ração', html: 'ração', rtf: 'ração', csv: 'ração', pdf: 'ração', docx: 'ração', odt: 'ração', epub: 'ração', xlsx: 'ração', xls: 'ração', ods: 'ração', doc: 'mundo' };
const COM_TEXTO_LEGIVEL: FormatoSaida[] = ['txt', 'md', 'html', 'csv', 'rtf', 'docx', 'odt', 'epub', 'xlsx', 'xls', 'ods', 'pdf'];
async function marcaPresente(para: FormatoSaida, arquivos: SaidaMemoria[], marca: string): Promise<boolean | null> {
  if (!COM_TEXTO_LEGIVEL.includes(para)) return null;
  const textos: string[] = [];
  for (const a of arquivos) {
    if (['txt', 'md', 'html', 'csv', 'rtf'].includes(para)) textos.push(strFromU8(a.bytes));
    else if (para === 'docx') textos.push(strFromU8(unzipSync(a.bytes)['word/document.xml']));
    else if (para === 'odt') textos.push(strFromU8(unzipSync(a.bytes)['content.xml']));
    else if (para === 'epub') for (const v of Object.values(unzipSync(a.bytes))) textos.push(strFromU8(v));
    else if (para === 'xlsx' || para === 'xls' || para === 'ods') {
      const wb = XLSX.read(a.bytes, { type: 'array' });
      for (const nome of wb.SheetNames) textos.push(XLSX.utils.sheet_to_csv(wb.Sheets[nome]));
    } else if (para === 'pdf') {
      const doc = await pdfjs.getDocument({ data: a.bytes.slice(), isEvalSupported: false }).promise;
      for (let i = 1; i <= doc.numPages; i++) {
        const tc = await (await doc.getPage(i)).getTextContent();
        textos.push(tc.items.map(it => (it as { str?: string }).str ?? '').join(' '));
      }
    }
  }
  const todo = textos.join('\n');
  if (para === 'rtf') return todo.includes(marca) || todo.includes("\\'e7\\'e3o") || todo.includes('\\u231');
  return todo.includes(marca);
}

// ───────── a matriz ─────────
type Status = '✅' | '⚠️' | '○' | '❌';
interface Linha { de: FormatoEntrada; para: FormatoSaida; status: Status; motivo: string; ms: number; pico: number }
const linhas: Linha[] = [];
const entradasSuportadas = FORMATOS_ENTRADA.filter(f => f in LEITORES || f in FONTES_DE_PAGINAS);
const pares: { de: FormatoEntrada; para: FormatoSaida }[] = entradasSuportadas.flatMap(de => formatosDeSaida(de).map(para => ({ de, para })));
const DECODIFICADOR_TESTE = new Set<FormatoEntrada>(['gif', 'bmp', 'webp']);

async function rodar(de: FormatoEntrada, para: FormatoSaida): Promise<Linha> {
  const am = await amostra(de);
  if ('falta' in am) return { de, para, status: '○', motivo: `não testado: ${am.falta}`, ms: 0, pico: 0 };
  const r: Executado & { erro?: { codigo: string; mensagem: string } } = await converterNoNode({ entradas: [am], para });
  const ms = Math.round(r.ms), pico = Math.round(r.pico / 1024);
  const naoVerificavel = (motivo: string): Linha => ({ de, para, status: '○', motivo, ms, pico });
  if (r.erro) {
    if (de === 'heic' && r.erro.codigo === 'NAO_SUPORTADO') return naoVerificavel('no node não há a ponte HEIC do aparelho (recusa, como previsto)');
    if (r.erro.codigo === 'NAO_SUPORTADO' && /neste (aparelho|PC)/.test(r.erro.mensagem)) return naoVerificavel('gravação de imagem usa canvas do navegador (render.ts); no node não há');
    if (de === 'pdf' && r.erro.codigo === 'INTERNO' && planoDoPdf(para).modo !== 'texto') return naoVerificavel('a página é rasterizada com canvas do navegador (document.createElement); no node não há');
    if (de === 'svg' && r.erro.codigo === 'INVALIDO') return naoVerificavel('a rasterização do SVG usa DOM (Image/canvas); no node a falha cai como INVALIDO genérico');
    return { de, para, status: '❌', motivo: `${r.erro.codigo}: ${r.erro.mensagem}`, ms, pico };
  }
  if (r.arquivos.length === 0) return { de, para, status: '❌', motivo: 'converteu sem gerar arquivo', ms, pico };
  for (const a of r.arquivos) {
    const p = validar(para, a);
    if (p) return { de, para, status: '❌', motivo: `saída inválida: ${p}`, ms, pico };
  }
  const marca = MARCA[de];
  if (marca && (await marcaPresente(para, r.arquivos, marca)) === false) {
    return { de, para, status: '❌', motivo: `perdeu o texto da entrada (marcador "${marca}" não sai na saída)`, ms, pico };
  }
  const avisos = r.resultado.avisos.map(a => `${a.codigo}${a.quantidade > 1 ? ` (x${a.quantidade})` : ''}`).join(', ');
  if (DECODIFICADOR_TESTE.has(de)) return { de, para, status: '⚠️', motivo: 'decodificador de TESTE (pixels constantes do tamanho do cabeçalho): prova o encadeamento, não a decodificação' + (avisos ? `; avisos: ${avisos}` : ''), ms, pico };
  if (avisos) return { de, para, status: '⚠️', motivo: 'converte com aviso: ' + avisos, ms, pico };
  return { de, para, status: '✅', motivo: '', ms, pico };
}

// Cobertura estrutural: todo escritor registrado é saída de algum par; todo leitor é entrada; forma tem caminho.
await test(`cobertura: ${pares.length} pares derivados; todo escritor registrado é saída de algum par`, () => {
  const saidas = new Set(pares.map(p => p.para));
  for (const f of Object.keys(ESCRITORES) as FormatoSaida[]) assert.ok(saidas.has(f), `escritor ${f} sem par`);
  for (const f of Object.keys(LEITORES) as FormatoEntrada[]) assert.ok(pares.some(p => p.de === f), `leitor ${f} sem par`);
});
await test('cobertura: todo par declarado pelo registro tem escritor e forma compatível (adaptável)', () => {
  for (const { de, para } of pares) {
    assert.ok(ESCRITORES[para], `${de}→${para}: sem escritor`);
    const forma = de === 'pdf' ? planoDoPdf(para).forma : ENTRADAS[de].forma;
    assert.ok(podeAdaptar(forma as 'fluxo' | 'fixo' | 'planilha', SAIDAS[para].aceita), `${de}→${para}: forma sem caminho`);
  }
});

for (const { de, para } of pares) {
  const linha = await rodar(de, para);
  linhas.push(linha);
  console.log(`MATRIZ|${de}|${para}|${linha.status}|${linha.motivo}|${linha.ms}|${linha.pico}`);
  const nome = `${de} → ${para}`;
  if (linha.status === '❌') await strict.bugAberto(`M-${de}-${para}`, nome, () => { throw new Error(linha.motivo); });
  else await test(nome, () => assert.notEqual(linha.status, '❌'));
}

// Ponta a ponta com CONTEÚDO (não só assinatura): o texto tem que estar dentro da saída.
await test('ponta a ponta: TXT → PDF; o pdf.js relê o texto com acentos', async () => {
  const r = await converterNoNode({ entradas: [await amostra('txt') as Amostra], para: 'pdf' });
  assert.equal(r.erro, undefined);
  const doc = await pdfjs.getDocument({ data: r.arquivos[0].bytes.slice(), isEvalSupported: false }).promise;
  const texto = (await (await doc.getPage(1)).getTextContent()).items.map(i => (i as { str?: string }).str ?? '').join(' ');
  assert.ok(texto.includes('Parágrafo'), 'texto da página');
  assert.ok(texto.includes('ração'), 'acentos');
});
await test('ponta a ponta: MD → DOCX; word/document.xml traz o título e a tabela', async () => {
  const r = await converterNoNode({ entradas: [await amostra('md') as Amostra], para: 'docx' });
  assert.equal(r.erro, undefined);
  const xml = strFromU8(unzipSync(r.arquivos[0].bytes)['word/document.xml']);
  assert.ok(xml.includes('Título de teste'), 'título');
  assert.ok(xml.includes('<w:tbl>'), 'tabela');
});

// Caso GRANDE medido (tempo de CPU e relógio, tests/tempo.ts): TXT de ~470 KB (4 000 parágrafos) → PDF e → DOCX.
{
  const paragrafos: string[] = [];
  for (let i = 0; i < 4000; i++) paragrafos.push(`Parágrafo ${i + 1} do caso grande: ação, coração e canção; texto de teste para medir tempo e memória do conversor.`);
  const grande = { nome: 'grande.txt', bytes: enc.encode(paragrafos.join('\n\n')) };
  for (const para of ['pdf', 'docx'] as const) {
    let r: Executado & { erro?: { codigo: string; mensagem: string } } | null = null;
    const m = await medir(async () => { r = await converterNoNode({ entradas: [grande], para }); });
    const pico = Math.round((r!.pico) / 1024 / 1024);
    console.log(`TEMPO|txt→${para}|${Math.round(grande.bytes.length / 1024)} KB|CPU ${Math.round(m.cpuMs)} ms|relógio ${Math.round(m.relogioMs)} ms|pico ~${pico} MB|${r!.erro ? r!.erro.codigo : 'ok'}`);
    await test(`caso grande: TXT ~470 KB → ${para} dentro do teto de tempo (tests/tempo.ts)`, () => {
      assert.equal(r!.erro, undefined, r!.erro?.codigo);
      assert.ok(dentroDoLimite(m, 30_000), explica(m, 30_000));
    });
  }
}

const cont = (s: Status) => linhas.filter(l => l.status === s).length;
console.log(`\n${cont('✅')} ✅ · ${cont('⚠️')} ⚠️ · ${cont('○')} ○ · ${cont('❌')} ❌ de ${linhas.length} pares`);
console.log(`${passed} ok, ${failed} falharam`);
strict.fimStrict();
if (failed) process.exit(1);
