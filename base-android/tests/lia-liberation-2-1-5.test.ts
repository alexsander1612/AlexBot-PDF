// tests/lia-liberation-2-1-5.test.ts : Liberation Sans 2.1.5 (OFL-1.1) como fonte padrão do pdf.js (Lia, 12/12/2026,
// decisão do Ale: a 1.07.4 tinha licença não provada, ver o registro interno do projeto (fora deste repositório)). Um PDF SEM fonte embutida
// (Helvetica padrão) tem de continuar desenhando texto com as fontes de public\vendor\pdfjs\standard_fonts.
// Provas: (a) os 4 TTF têm o SHA-256 registrado em ORIGEM.txt; (b) o PDF de teste não embute fonte;
// (c) renderizado pelo pdf.js (build legacy) com @napi-rs/canvas, sai texto escuro; (d) nenhum aviso de fonte
// aparece; (e) controles: página em branco não tem texto, e com pasta de fontes inexistente o aviso APARECE
// (assim (d) tem poder de detecção). Roda com: node tests/lia-liberation-2-1-5.test.ts. Sem rede: tudo local.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

/** Pasta das fontes padrão do pdf.js no app (a mesma que o motor usa em src\core\pdf\engine.ts). */
const FONTES = fileURLToPath(new URL('../public/vendor/pdfjs/standard_fonts/', import.meta.url));
/** SHA-256 dos 4 TTF da Liberation Sans 2.1.5, iguais aos registrados em ORIGEM.txt. */
const ESPERADO: Record<string, string> = {
  'LiberationSans-Regular.ttf': '76d04c18ea243f426b7de1f3ad208e927008f961dc5945e5aad352d0dfde8ee8',
  'LiberationSans-Bold.ttf': '788abee4c806d660e8aee46689dd8540cd4bb98da03dcc9d171ce3efd99a9173',
  'LiberationSans-Italic.ttf': 'e5bae5c4cde31f22142753855f4f8fb86da6ff39955ed3c0a11248b0d16948b0',
  'LiberationSans-BoldItalic.ttf': '698da70fc191cc5f33ad4d6d3fe830fe4624b898ea2e3169955928b7c491f1ee',
};
/** Limiar de "escuro": cada canal abaixo de 128 num pixel de texto preto sobre branco. */
const LIMIAR_ESCURO = 128;
/** Mínimo de pixels escuros para aceitar que há texto desenhado (um "Coração São Paulo" a 36 pt tem milhares). */
const MIN_PIXELS_TEXTO = 500;

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

/** PDF de uma página com texto em Helvetica padrão (não embutida). `comTexto=false` faz a página em branco. */
async function pdfDeTeste(comTexto: boolean): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const pagina = doc.addPage([400, 100]);
  if (comTexto) {
    const helv = await doc.embedFont(StandardFonts.Helvetica);
    pagina.drawText('Coração São Paulo', { x: 20, y: 40, size: 36, font: helv, color: rgb(0, 0, 0) });
  }
  // useObjectStreams: false deixa o dicionário da fonte em claro (com object streams ele fica comprimido e a
  // checagem de /BaseFont não enxerga). Não muda o que a prova mede (ausência de /FontFile e a renderização).
  return doc.save({ useObjectStreams: false });
}

/**
 * Renderiza a página 1 com o pdf.js em `pastaFontes`. Devolve quantos pixels são escuros e os avisos de fonte
 * que o pdf.js imprimiu (ele avisa pelo console). Restaura o console mesmo se der erro.
 */
async function renderizar(bytes: Uint8Array, pastaFontes: string) {
  const avisos: string[] = [];
  const logOriginal = console.log, warnOriginal = console.warn;
  const captura = (...a: unknown[]) => {
    const t = a.map(String).join(' ');
    if (/Unable to load font|standard_fonts|Ensure that|Liberation/i.test(t)) avisos.push(t);
  };
  console.log = captura; console.warn = captura;
  try {
    const doc = await pdfjs.getDocument({ data: bytes.slice(), standardFontDataUrl: pastaFontes, verbosity: 1 }).promise;
    const pagina = await doc.getPage(1);
    const vp = pagina.getViewport({ scale: 1 });
    const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await pagina.render({ canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport: vp }).promise;
    const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let escuros = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (px[i] < LIMIAR_ESCURO && px[i + 1] < LIMIAR_ESCURO && px[i + 2] < LIMIAR_ESCURO) escuros++;
    }
    return { escuros, avisos };
  } finally {
    console.log = logOriginal; console.warn = warnOriginal;
  }
}

await test('(a) os 4 TTF da pasta têm o SHA-256 da Liberation Sans 2.1.5 registrado em ORIGEM.txt', () => {
  for (const [nome, sha] of Object.entries(ESPERADO)) {
    const real = createHash('sha256').update(readFileSync(FONTES + nome)).digest('hex');
    assert.equal(real, sha, `hash de ${nome}`);
  }
});

await test('(b) o PDF de teste não embute fonte (Helvetica padrão, sem FontFile)', async () => {
  const texto = Buffer.from(await pdfDeTeste(true)).toString('latin1');
  assert.equal(texto.includes('/FontFile'), false, 'não pode haver fonte embutida');
  assert.match(texto, /\/BaseFont\s*\/Helvetica/, 'a fonte é a padrão Helvetica');
});

await test('(c) com a Liberation 2.1.5, o texto sem fonte embutida sai escuro na renderização do pdf.js', async () => {
  const r = await renderizar(await pdfDeTeste(true), FONTES);
  assert.ok(r.escuros >= MIN_PIXELS_TEXTO, `pixels escuros: ${r.escuros} (mínimo ${MIN_PIXELS_TEXTO})`);
});

await test('(d) nenhum aviso de fonte ao renderizar com a pasta do app', async () => {
  const r = await renderizar(await pdfDeTeste(true), FONTES);
  assert.deepEqual(r.avisos, [], 'o pdf.js não pode reclamar de fonte padrão');
});

await test('(e1) controle: página em branco não tem pixels de texto', async () => {
  const r = await renderizar(await pdfDeTeste(false), FONTES);
  assert.equal(r.escuros, 0, 'página em branco sem texto');
});

await test('(e2) controle: com pasta de fontes inexistente o aviso aparece (o teste (d) detecta falha)', async () => {
  const r = await renderizar(await pdfDeTeste(true), FONTES + 'pasta-que-nao-existe/');
  assert.ok(r.avisos.length > 0, 'sem a pasta, o pdf.js deve avisar; se não avisa, o teste (d) não serve');
});

console.log(`\nlia-liberation-2-1-5: ${passed} passaram, ${failed} falharam`);
if (failed) process.exit(1);
