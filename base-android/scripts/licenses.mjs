// Gera src/settings/licenses.json: licenças de código aberto de tudo o que vai dentro do app.
//   node scripts/licenses.mjs
// Lê as dependências de produção do package.json (e as dependências delas, recursivamente) em node_modules,
// mais os recursos que não são pacotes npm (fontes da interface, fontes Noto e fontes padrão do pdf.js).
// Só lê arquivos locais; não acessa a rede. Os textos são guardados como texto puro (a tela mostra em <pre>).
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = p => JSON.parse(readFileSync(p, 'utf8'));
const pkg = readJson(join(root, 'package.json'));

/** Acha a pasta do pacote como o Node faz: node_modules do pai, subindo até a raiz. */
function resolvePkg(name, fromDir) {
  let dir = fromDir;
  for (;;) {
    const cand = join(dir, 'node_modules', name);
    if (existsSync(join(cand, 'package.json'))) return cand;
    if (dir === root || dir === dirname(dir)) return null;
    dir = dirname(dir);
    if (dir.endsWith('/node_modules')) dir = dirname(dir);
  }
}

const LICENSE_FILE = /^(licen[cs]e|copying)([.-].*)?$/i;
const NOTICE_FILE = /^notice(\..*)?$/i;
function licenseFiles(dir) {
  const names = readdirSync(dir);
  const lic = names.filter(n => LICENSE_FILE.test(n)).sort();
  const notice = names.filter(n => NOTICE_FILE.test(n)).sort();
  return { lic, notice };
}

const licenseId = l => (typeof l === 'string' ? l : l?.type ?? (Array.isArray(l) ? l.map(x => x.type ?? x).join(' OR ') : 'desconhecida'));
const authorOf = p => (typeof p.author === 'string' ? p.author : p.author?.name) ?? (p.contributors?.[0]?.name ?? null);

const APACHE = readFileSync(join(root, 'node_modules/pdfjs-dist/LICENSE'), 'utf8');
const mit = who => `MIT License\n\nCopyright (c) ${who}\n\nPermission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.\n`;
const isc = who => `ISC License\n\nCopyright (c) ${who}\n\nPermission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.\n`;

const bsd3 = who => `BSD 3-Clause License\n\nCopyright (c) ${who}\n\nRedistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.\n`;

/* textos deduplicados: muitas licenças MIT/Apache são idênticas */
const texts = {};
function addText(t) {
  const clean = t.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim() + '\n';
  const id = createHash('sha1').update(clean).digest('hex').slice(0, 12);
  texts[id] = clean;
  return id;
}

const items = [];
const warnings = [];
const seen = new Set();
// Fase C (parecer do Davi, replica/juridico/2026-12-07-licencas-fase-c): pacotes que estão em node_modules mas não devem gerar entrada automática.
const FORA_DA_LISTA = new Set([
  '@tesseract.js-data/por', '@tesseract.js-data/eng', // entram em `extras`, com a origem verdadeira dos dados (o package.json diz "MIT" sem texto)
  'node-fetch', 'opencollective-postinstall',          // só no caminho Node do tesseract.js; não vão no APK (parecer do Elo, §4.4)
  '@types/node',                                       // só tipos; dependência declarada do docx
]);
function walk(name, fromDir, direct) {
  if (FORA_DA_LISTA.has(name)) return;
  const dir = resolvePkg(name, fromDir);
  if (!dir) { warnings.push(`não encontrado em node_modules: ${name}`); return; }
  const p = readJson(join(dir, 'package.json'));
  const key = `${p.name}@${p.version}`;
  if (seen.has(key)) return;
  seen.add(key);
  const license = licenseId(p.license ?? p.licenses);
  const { lic, notice } = licenseFiles(dir);
  let text, source;
  if (lic.length) {
    text = lic.map(f => readFileSync(join(dir, f), 'utf8')).join('\n\n');
    source = 'arquivo';
  } else {
    const who = authorOf(p) ?? `os autores de ${p.name}`;
    if (/^MIT$/i.test(license)) text = mit(who);
    else if (/^ISC$/i.test(license)) text = isc(who);
    else if (/^Apache-2\.0$/i.test(license)) text = APACHE;
    else { text = `Licença declarada no package.json: ${license}. O pacote não traz o arquivo da licença.`; warnings.push(`sem texto de licença: ${key} (${license})`); }
    source = 'modelo';
  }
  if (notice.length) text += '\n\n' + notice.map(f => readFileSync(join(dir, f), 'utf8')).join('\n\n');
  items.push({ name: p.name, version: p.version, license, direct, source, homepage: typeof p.homepage === 'string' ? p.homepage : undefined, text: addText(text) });
  for (const dep of Object.keys(p.dependencies ?? {})) walk(dep, dir, false);
}
for (const dep of Object.keys(pkg.dependencies ?? {})) walk(dep, root, true);

/* recursos que não são pacotes npm, mas vão dentro do app */
const pdfjsVer = readJson(join(root, 'node_modules/pdfjs-dist/package.json')).version;
const extras = [
  { name: 'Atkinson Hyperlegible Next (fonte da interface)', version: 'VF', license: 'OFL-1.1', file: 'public/fonts/OFL-AtkinsonHyperlegibleNext.txt', note: 'public/fonts/AtkinsonHyperlegibleNext-VF.ttf' },
  // E1 (Fase C, V1): títulos da interface (font-hud). OFL sem nome reservado.
  { name: 'Chakra Petch (fonte dos títulos da interface)', version: '1.000', license: 'OFL-1.1', file: 'public/fonts/OFL-ChakraPetch.txt', note: 'public/fonts/ChakraPetch-SemiBold.ttf e ChakraPetch-Bold.ttf' },
  // E1b (D120): a Literata saiu da interface; fica só como reserva de símbolos embutida (subset) nos PDFs do usuário (core/edit/fonts.ts, SYMBOLS_FILE).
  { name: 'Literata (fonte dos símbolos embutidos nos PDFs)', version: '3.103 (VF)', license: 'OFL-1.1', file: 'public/fonts/OFL-Literata.txt', note: 'public/fonts/Literata-VF.ttf (não é usada na interface)' },
  // E2 (Fase C): Carlito tem "Reserved Font Name": os 4 TTF vão no APK SEM alteração (nada de subset, WOFF2 ou edição antes do build).
  // O subset só acontece dentro do PDF do usuário, o que a OFL permite (preâmbulo e cláusula 5).
  { name: 'Carlito (fonte embutida nos PDFs criados nas conversões)', version: '1.104', license: 'OFL-1.1', file: 'public/fonts/OFL-Carlito.txt', note: 'public/fonts/Carlito-*.ttf (4 estilos, arquivos originais sem alteração)' },
  // E3 (Fase C): dados treinados do OCR. Os pacotes @tesseract.js-data/* dizem "MIT" sem trazer texto de licença; a origem documentada
  // (tesseract.js docs/faq.md) é o tessdata_best do projeto Tesseract. "A confirmar" no parecer do Davi: licença publicada no repositório de origem.
  { name: 'Dados de reconhecimento de texto (OCR): português e inglês', version: '@tesseract.js-data/por e /eng 1.0.0 (4.0.0_best_int)', license: 'Apache-2.0',
    textRaw: 'Arquivos por.traineddata e eng.traineddata, usados para reconhecer texto em imagens.\n\n'
      + 'Origem: modelos "tessdata_best" do projeto Tesseract OCR (https://github.com/tesseract-ocr/tessdata_best), convertidos para inteiros '
      + 'e empacotados pelo projeto Tesseract.js (https://github.com/naptha/tessdata) nos pacotes @tesseract.js-data/por e @tesseract.js-data/eng, versão 1.0.0.\n\n'
      + 'O projeto Tesseract distribui seus dados treinados sob a Apache License 2.0 (Copyright Hewlett Packard Company; Google Inc.). '
      + 'Os pacotes npm declaram a licença "MIT" no package.json, mas não trazem texto de licença nem aviso de copyright próprios. '
      + 'Por isso mostramos aqui a licença do material de origem.\n\n' + APACHE,
    note: 'vendor/tessdata' },
  // E4 (Fase C): código que o worker.min.js do tesseract.js embute e que não é dependência declarada (não aparece no walk).
  // A primeira parte é o arquivo de avisos que o próprio pacote distribui, sem alteração.
  { name: 'Embutidos no worker do Tesseract.js: buffer, ieee754 e base64-js', version: 'as versões embutidas no tesseract.js 7.0.0', license: 'MIT e BSD-3-Clause',
    textRaw: 'Avisos distribuídos com o tesseract.js (dist/worker.min.js.LICENSE.txt):\n\n'
      + readFileSync(join(root, 'node_modules/tesseract.js/dist/worker.min.js.LICENSE.txt'), 'utf8')
      + '\n\n----------------------------------------------------------------------\nbuffer\n\n' + mit('Feross Aboukhadijeh')
      + '\n----------------------------------------------------------------------\nieee754\n\n' + bsd3('Feross Aboukhadijeh')
      + '\n----------------------------------------------------------------------\nbase64-js\n\n' + readFileSync(join(root, 'node_modules/base64-js/LICENSE'), 'utf8'),
    note: 'vendor/tesseract/worker.min.js' },
  // E5 (Fase C): bibliotecas compiladas dentro do núcleo wasm do OCR. O pacote tesseract.js-core não lista esses avisos;
  // a lista foi levantada pelo Davi a partir dos textos dentro do wasm (ver o parecer para o que ainda é "a confirmar").
  { name: 'Embutidos no núcleo de OCR: Tesseract, Leptonica, libpng, zlib, libjpeg, LibTIFF, libwebp e giflib', version: 'as versões compiladas no tesseract.js-core 7.0.0',
    license: 'Apache-2.0, BSD, libpng, zlib, IJG, libtiff e MIT', file: 'scripts/licencas-terceiros/avisos-nucleo-ocr.txt', note: 'vendor/tesseract/core' },
  // E6 (Fase C): trecho adaptado do stream-browserify dentro do docx (dist/index.mjs). O aviso MIT só existe em comentário e some na minificação.
  { name: 'Embutido no docx: trecho adaptado do stream-browserify', version: '3.0.0', license: 'MIT', file: 'scripts/licencas-terceiros/aviso-docx-stream.txt', note: 'dentro do docx 9.16.2' },
  { name: 'Noto Sans (fontes)', version: '2.x', license: 'OFL-1.1', file: 'public/fonts/OFL.txt', note: 'public/fonts/NotoSans-*.ttf' },
  { name: 'Fontes padrão do pdf.js: Foxit', version: pdfjsVer, license: 'BSD-3-Clause (Foxit)', file: 'node_modules/pdfjs-dist/standard_fonts/LICENSE_FOXIT', note: 'vendor/pdfjs/standard_fonts' },
  // Etapa 2 (D88): as 4 LiberationSans do pdf.js ficam (só desenham as fontes padrão na tela; não vão para os PDFs do usuário).
  // Desde 12/12/2026 (decisão do Ale) são a Liberation Sans 2.1.5, OFL-1.1 oficial, no lugar da 1.07.4 cuja licença não estava provada
  // (parecer do Davi, o registro interno do projeto (fora deste repositório)). O texto é o LICENSE oficial da 2.1.5, copiado para esta pasta com SHA-256 registrado em ORIGEM.txt.
  // Atenção: scripts\copy-assets.mjs recria a pasta a partir de node_modules\pdfjs-dist; sem ajuste nele, o build volta para a 1.07.4.
  { name: 'Fontes padrão do pdf.js: Liberation Sans', version: '2.1.5', license: 'OFL-1.1', file: 'public/vendor/pdfjs/standard_fonts/LICENSE_LIBERATION', note: 'vendor/pdfjs/standard_fonts (Liberation Sans 2.1.5, origem e hashes em ORIGEM.txt)' },
  // L1 (G24): mapas de caracteres do pdf.js. A BSD-3-Clause exige o aviso da Adobe em distribuição binária: o texto fica como está.
  { name: 'Mapas de caracteres do pdf.js (CMaps da Adobe)', version: pdfjsVer, license: 'BSD-3-Clause', file: 'node_modules/pdfjs-dist/cmaps/LICENSE', note: 'vendor/pdfjs/cmaps' },
  // L3 (G24): bibliotecas do app Android, versões do APK 0.2.0 (inventário do Elo §3). Todas Apache-2.0.
  // "a confirmar" só fecha com `gradle :app:dependencies --offline` (coordenador). Quem mudar o variables.gradle atualiza aqui.
  { name: 'AndroidX (activity 1.8.0, appcompat 1.6.1, coordinatorlayout 1.2.0, core 1.12.0, core-splashscreen 1.0.1, fragment 1.6.2, webkit 1.9.0, emoji2 1.2.0, savedstate 1.2.1, startup 1.1.1, profileinstaller 1.3.0, lifecycle e arch.core a confirmar, e dependências)',
    version: 'ver nome', license: 'Apache-2.0', textRaw: 'Copyright The Android Open Source Project.\n\n' + APACHE, note: 'código nativo do app Android' },
  { name: 'Apache Cordova Android (framework)', version: '10.1.1', license: 'Apache-2.0',
    textRaw: 'Apache Cordova\nCopyright The Apache Software Foundation.\nThis product includes software developed at The Apache Software Foundation.\n\n' + APACHE, note: 'usado pelo Capacitor' },
  { name: 'Kotlin (biblioteca padrão) e kotlinx.coroutines', version: '1.9.10 / 1.6.4', license: 'Apache-2.0',
    textRaw: 'Copyright JetBrains s.r.o. e colaboradores do Kotlin.\n\n' + APACHE, note: 'código nativo do app Android' },
];
for (const e of extras) {
  let raw = e.textRaw;
  if (!raw) {
    const p = join(root, e.file);
    if (!existsSync(p)) { warnings.push(`arquivo de licença ausente: ${e.file}`); continue; }
    raw = readFileSync(p, 'utf8');
  }
  items.push({ name: e.name, version: e.version, license: e.license, direct: true, source: 'recurso', note: e.note, text: addText(raw) });
}

items.sort((a, b) => Number(b.direct) - Number(a.direct) || a.name.localeCompare(b.name));
const out = join(root, 'src/settings/licenses.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ generated: new Date().toISOString().slice(0, 10), items, texts }, null, 1) + '\n');
const bytes = readFileSync(out).length;
console.log(`licenses: ${items.length} itens (${items.filter(i => i.direct).length} diretos), ${Object.keys(texts).length} textos distintos, ${(bytes / 1024).toFixed(0)} KB -> src/settings/licenses.json`);
for (const w of warnings) console.warn('aviso:', w);
