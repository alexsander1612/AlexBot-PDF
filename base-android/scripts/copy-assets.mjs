// Copia para public/vendor/ os arquivos que o app carrega em tempo de execução (nada vem de CDN).
// node scripts/copy-assets.mjs  (roda antes do vite build)
import { cpSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = p => join(root, 'node_modules', p);
const out = p => join(root, 'public', 'vendor', p);

let n = 0;
function file(src, dst, optional = false) {
  if (!existsSync(src)) { if (optional) return; throw new Error(`Falta ${src}`); }
  mkdirSync(dirname(dst), { recursive: true }); copyFileSync(src, dst); n++;
}
function dir(src, dst) {
  if (!existsSync(src)) throw new Error(`Falta ${src}`);
  rmSync(dst, { recursive: true, force: true }); cpSync(src, dst, { recursive: true }); n++;
}

// pdf.js: mapas de caracteres (CJK etc.) e fontes padrão
dir(nm('pdfjs-dist/cmaps'), out('pdfjs/cmaps'));
dir(nm('pdfjs-dist/standard_fonts'), out('pdfjs/standard_fonts'));

// Liberation Sans 2.1.5 (OFL-1.1) no lugar da 1.07.4 que vem no pdfjs-dist (troca de 12/12/2026, ordem do Ale).
// Os 4 TTF ficam versionados em vendor-fontes/ e o SHA-256 é conferido; se não bater, o build para
// (sem isso o dir() acima traria a versão antiga de volta a cada build).
const LIBERATION = {
  'LiberationSans-Regular.ttf': '76d04c18ea243f426b7de1f3ad208e927008f961dc5945e5aad352d0dfde8ee8',
  'LiberationSans-Bold.ttf': '788abee4c806d660e8aee46689dd8540cd4bb98da03dcc9d171ce3efd99a9173',
  'LiberationSans-Italic.ttf': 'e5bae5c4cde31f22142753855f4f8fb86da6ff39955ed3c0a11248b0d16948b0',
  'LiberationSans-BoldItalic.ttf': '698da70fc191cc5f33ad4d6d3fe830fe4624b898ea2e3169955928b7c491f1ee',
};
for (const [nome, sha] of Object.entries(LIBERATION)) {
  const origem = join(root, 'vendor-fontes', 'liberation-2.1.5', nome);
  const real = createHash('sha256').update(readFileSync(origem)).digest('hex');
  if (real !== sha) throw new Error(`SHA-256 diferente em ${nome}: esperado ${sha}, veio ${real}. Build interrompido.`);
  file(origem, out(`pdfjs/standard_fonts/${nome}`));
}
// A licença da fonte (OFL) acompanha os arquivos, como antes.
file(join(root, 'vendor-fontes', 'liberation-2.1.5', 'LICENSE_LIBERATION'), out('pdfjs/standard_fonts/LICENSE_LIBERATION'));

// OCR das conversões (Fase C, D119 Q7): SÓ estes 6 arquivos, locais, com SHA-256 conferido (parecer do Elo).
const OCR = [
  ['tesseract.js/dist/worker.min.js', 'tesseract/worker.min.js', '576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d'],
  ['tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js', 'tesseract/core/tesseract-core-relaxedsimd-lstm.wasm.js', '861a536cf9ef8e63cb644d57bab39c388f37f7d6b6f60024b741c5f6b39a59b3'],
  ['tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'tesseract/core/tesseract-core-simd-lstm.wasm.js', 'c58b46a4c796c0b8afccf77591d5b875b6896b45d402bbce8caa6f5362447b38'],
  ['tesseract.js-core/tesseract-core-lstm.wasm.js', 'tesseract/core/tesseract-core-lstm.wasm.js', 'eef5f8b2f8e20e150680b20adaec4a60babafee3adbe8a94583c81fee46e8680'],
];
rmSync(out('tesseract'), { recursive: true, force: true });
rmSync(out('tessdata'), { recursive: true, force: true });
for (const [src, dst, sha] of OCR) {
  const real = createHash('sha256').update(readFileSync(nm(src))).digest('hex');
  if (real !== sha) throw new Error(`SHA-256 diferente em ${src}: esperado ${sha}, veio ${real}. Build interrompido.`);
  file(nm(src), out(dst));
}

// Dados de idioma: o Android Gradle Plugin descompacta *.gz e tira a extensão dentro do APK, então levamos
// os arquivos JÁ descompactados (gzip:false no OCR), com o SHA-256 do conteúdo descompactado conferido.
const TESSDATA = {
  por: '42fab1f017aedab69b92bdecc01bbb11166cd3b177575612ee860f8e2825ece0',
  eng: '5dc5d8d640a212c9d6184921ba103b186f50e0fed9ee716c53e6b312b400d747',
};
for (const [idioma, esperado] of Object.entries(TESSDATA)) {
  const bytes = gunzipSync(readFileSync(nm(`@tesseract.js-data/${idioma}/4.0.0_best_int/${idioma}.traineddata.gz`)));
  const sha = createHash('sha256').update(bytes).digest('hex');
  if (sha !== esperado) throw new Error(`SHA-256 de ${idioma}.traineddata descompactado não confere (${sha}). Build interrompido.`);
  mkdirSync(out('tessdata'), { recursive: true });
  writeFileSync(out(`tessdata/${idioma}.traineddata`), bytes); n++;
}

console.log(`copy-assets: ${n} itens copiados para public/vendor/`);
