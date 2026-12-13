// Íris: gera o ícone do PDF PC (pdfpc.ico com 7 tamanhos e pdfpc-256.png), com FUNDO TRANSPARENTE e o desenho
// ocupando quase todo o quadro (régua: o ícone do Claude, cujo símbolo ocupa a caixa inteira).
//
// O QUE FAZ: pega a arte do launcher do Android (AlexBot, orbe e rótulo PDF sobre um quadro preto), tira o fundo
// preto, limpa a borda, recorta a caixa do desenho e o encaixa em cada tamanho com 3% de margem (94% de ocupação).
// Para tamanhos pequenos (16 a 48 px), usa um recorte mais fechado no rosto e no busto, para continuar legível.
// COMO FAZ: a janela oculta do Electron processa os pixels; o fundo preto é removido por preenchimento a partir das
// bordas; o preto DENTRO do contorno do rótulo PDF sai pelo retângulo do rótulo (passo 1d, sem caixa preta atrás do
// "PDF"); a borda recebe alfa pelo brilho e tem a cor "desescurecida" (sem halo escuro); o resultado volta em PNG;
// este processo monta o ICO.
//
// Fonte: launcher do Android (origem-android\...\drawable-nodpi\ic_launcher_alex.png, 432 x 432). O APK extraído não
// tem essa arte em PNG de 432 px (os nomes dos PNG de res\ estão ofuscados); conferido.
//
// Uso (na raiz do projeto):
//   node_modules\electron\dist\electron.exe instalador\ferramentas-de-imagem\renderizar-icone
//   (opcional) ... renderizar-icone --saida <pasta>   (sem --saida, grava em instalador\assets)
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

// ---------- Caminhos (relativos a esta pasta) ----------
const PROJETO = path.resolve(__dirname, '..', '..', '..');
const ASSETS_PADRAO = path.resolve(__dirname, '..', '..', 'assets');
const ARG_SAIDA = process.argv.indexOf('--saida');
const SAIDA = ARG_SAIDA >= 0 && process.argv[ARG_SAIDA + 1] ? path.resolve(process.argv[ARG_SAIDA + 1]) : ASSETS_PADRAO;
const FONTE = path.join(PROJETO, 'origem-android', 'fonte-android-completo', 'leitorpdf', 'android', 'app', 'src', 'main', 'res', 'drawable-nodpi', 'ic_launcher_alex.png');
// Pasta de conferência (prévias e resumo). Fica DENTRO do projeto, em capturas\icone-sem-caixa (regra: nada fora da pasta).
const PASTA_CONFERENCIA = path.join(PROJETO, 'instalador', 'capturas', 'icone-sem-caixa');

// ---------- Medidas ----------
const TAMANHOS = [16, 24, 32, 48, 64, 128, 256];  // tamanhos do ICO
const TAMANHOS_SIMPLIFICADOS = [16, 24, 32, 48];  // recorte mais fechado no rosto e no busto
const MARGEM = 0.03;          // 3% de margem de cada lado: o desenho ocupa ~94% do quadro
const LUM_FUNDO = 34;         // brilho até o qual um pixel é "fundo preto" (0 a 255)
const LUM_BORDA = 70;         // brilho até o qual um pixel de borda ganha alfa parcial
const NEAR_PRETO = 16;        // canal máximo (0 a 255) até o qual um pixel é fundo preto preso dentro do anel
// Sementes (x, y) na arte de 432 px: pontos pretos dentro das áreas que ficam entre o anel e o orbe (medidos).
const SEMENTES_PRETO = [[90, 200], [100, 250], [330, 240], [70, 120], [360, 220]];
// Círculo do orbe na arte de 432 px (centro x, centro y, raio) e altura máxima da sombra (acima do ombro do busto).
// Medido com zoom de 3x (Íris, 12/12/2026): o orbe fica centrado perto de (216, 190) e a borda dourada está em raio ~99
// (x 117 no meio da altura). O céu preto entre o orbe e o anel ficava com raio 99 a 104 e aparecia como fatia escura
// dos dois lados do orbe. Por isso o raio foi de 104 para 96: tudo escuro e pouco saturado fora de 96 sai; o dourado não.
// Altura: as manchas que sobraram (medidas com zoom e cor, 12/12/2026) estavam em y 240 a 262, entre o orbe e os ombros
// do busto. Por isso o limite de altura subiu de 240 para 262. Dentro do raio 96 (rosto, barba e busto) nada muda; fora
// dele, entre y 240 e 262, só sai o escuro e pouco saturado. Isso precisa ser conferido no 256 e no 48 px.
const SOMBRA_CIRCULO = [216, 190, 96, 262];
const SOMBRA_MAX = 60;        // canal máximo da sombra (0 a 255): acima disso é cor de verdade, não sombra
const SOMBRA_SATURACAO = 20;  // diferença máxima entre o maior e o menor canal: sombra é cinza-azulada, o orbe é dourado
const RECORTE_SIMPLES = { x: 0.14, y: 0.22 };  // inset do recorte simplificado, como fração da caixa do desenho
// Rótulo "PDF" (medido na arte de 432 px, com zoom de 4x e grade de 10 px): o contorno dourado vai de x 158 a 274 e y 307 a 364.
// O preenchimento preto DENTRO desse contorno não está ligado à borda, então a etapa 1 não o tira. Aqui o retângulo
// (x0, y0, x1, y1) é um pouco maior que o contorno; dentro dele sai só o pixel escuro e pouco saturado.
// O dourado do contorno e das letras é saturado e claro, então NÃO sai.
const ROTULO = { caixa: [157, 309, 276, 366], lumFundo: 34, lumBorda: 70, saturacaoMax: 40 };

// ICO: cabeçalho + uma entrada por tamanho, cada uma com PNG dentro (aceito pelo Windows Vista em diante).
function montarIco(entradas) {
  const cab = Buffer.alloc(6);
  cab.writeUInt16LE(0, 0);                      // reservado
  cab.writeUInt16LE(1, 2);                      // tipo 1 = ícone
  cab.writeUInt16LE(entradas.length, 4);
  const dir = Buffer.alloc(16 * entradas.length);
  let offset = 6 + dir.length;
  const blocos = [];
  entradas.forEach((e, i) => {
    const o = i * 16;
    dir.writeUInt8(e.s >= 256 ? 0 : e.s, o);     // 0 significa 256 no formato ICO
    dir.writeUInt8(e.s >= 256 ? 0 : e.s, o + 1);
    dir.writeUInt8(0, o + 2);
    dir.writeUInt8(0, o + 3);
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);                // 32 bits com alfa
    dir.writeUInt32LE(e.png.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += e.png.length;
    blocos.push(e.png);
  });
  return Buffer.concat([cab, dir, ...blocos]);
}

// Roda dentro da janela (renderer). Função autocontida.
// O QUE FAZ: devolve o PNG de cada tamanho e a ocupação medida de cada um.
// COMO FAZ: (1) tira o fundo preto por preenchimento a partir da borda; (2) dá alfa parcial e cor limpa à borda;
// (3) acha a caixa do desenho; (4) desenha cada tamanho centralizado, com a margem, usando o recorte certo.
async function gerarIcones(b64, tamanhos, simplificados, opcoes) {
  const im = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = 'data:image/png;base64,' + b64; });
  const W = im.naturalWidth;
  const H = im.naturalHeight;
  const base = document.createElement('canvas');
  base.width = W;
  base.height = H;
  const gb = base.getContext('2d');
  gb.drawImage(im, 0, 0);
  const dados = gb.getImageData(0, 0, W, H);
  const d = dados.data;
  const lum = (i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

  // (1) Preenchimento a partir da borda: só o fundo preto LIGADO à borda é removido.
  const fundo = new Uint8Array(W * H);
  const fila = [];
  const empurra = (x, y) => {
    const p = y * W + x;
    if (fundo[p]) return;
    const i = p * 4;
    if (d[i + 3] > 8 && lum(i) > opcoes.lumFundo) return;
    fundo[p] = 1;
    fila.push(p);
  };
  for (let x = 0; x < W; x++) { empurra(x, 0); empurra(x, H - 1); }
  for (let y = 0; y < H; y++) { empurra(0, y); empurra(W - 1, y); }
  while (fila.length) {
    const p = fila.pop();
    const x = p % W;
    const y = (p - x) / W;
    if (x > 0) empurra(x - 1, y);
    if (x < W - 1) empurra(x + 1, y);
    if (y > 0) empurra(x, y - 1);
    if (y < H - 1) empurra(x, y + 1);
  }
  // (1b) Preto de fundo PRESO dentro do laço do anel (não ligado à borda). Medido na arte: esse fundo fica entre
  // 7 e 14 de cor, e o preto do rótulo PDF e da barba fica acima. Por isso parte de pontos-semente FIXOS dentro
  // dessas áreas (coordenadas na arte de 432 px) e só come pixels quase pretos ligados a elas.
  const sementes = opcoes.sementes;
  const filaPreta = [];
  for (const [sx, sy] of sementes) {
    const p = sy * W + sx;
    if (!fundo[p]) { fundo[p] = 1; filaPreta.push(p); }
  }
  while (filaPreta.length) {
    const p = filaPreta.pop();
    d[p * 4 + 3] = 0;
    const x = p % W;
    const y = (p - x) / W;
    const vizinhos = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]];
    for (const [nx, ny] of vizinhos) {
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const q = ny * W + nx;
      const j = q * 4;
      if (fundo[q] || d[j + 3] === 0) continue;
      if (Math.max(d[j], d[j + 1], d[j + 2]) > opcoes.nearPreto) continue;
      fundo[q] = 1;
      filaPreta.push(q);
    }
  }
  // (1c) Sombra escura ENTRE o anel e o orbe (tons medidos de 20 a 60, cinza-azulados). Regra: fica FORA do círculo do
  // orbe (cx, cy, raio) e ACIMA do ombro do busto (yMax). Só sai o escuro e pouco saturado: o dourado do orbe, o
  // turquesa do anel e o brilho do orbe são saturados ou claros, e NÃO saem.
  const [cx, cy, raio, yMax] = opcoes.sombraCirculo;
  for (let y = 0; y <= yMax; y++) for (let x = 0; x < W; x++) {
    if (Math.hypot(x - cx, y - cy) <= raio) continue;
    const i = (y * W + x) * 4;
    if (d[i + 3] === 0) continue;
    const mx = Math.max(d[i], d[i + 1], d[i + 2]);
    const mn = Math.min(d[i], d[i + 1], d[i + 2]);
    if (mx <= opcoes.sombraMax && mx - mn <= opcoes.sombraSaturacao) { d[i + 3] = 0; fundo[y * W + x] = 1; }
  }
  // (1d) Preenchimento preto DENTRO do contorno do rótulo "PDF" (não ligado à borda, então a etapa 1 não pega).
  // COMO FAZ: dentro do retângulo do rótulo, pixel escuro e pouco saturado recebe o mesmo alfa pelo brilho da etapa 2.
  // Quando o alfa dá zero, o pixel vira "fundo", e os vizinhos ganham borda na etapa 2. Dourado não sai (é saturado).
  const [rx0, ry0, rx1, ry1] = opcoes.rotulo.caixa;
  for (let y = ry0; y <= ry1; y++) for (let x = rx0; x <= rx1; x++) {
    const i = (y * W + x) * 4;
    if (d[i + 3] === 0) continue;
    const mx = Math.max(d[i], d[i + 1], d[i + 2]);
    const mn = Math.min(d[i], d[i + 1], d[i + 2]);
    if (mx - mn > opcoes.rotulo.saturacaoMax) continue;   // saturado: é dourado ou borda colorida, fica
    const l = lum(i);
    if (l >= opcoes.rotulo.lumBorda) continue;             // claro: é o dourado/a letra, fica
    const a = Math.max(0, Math.min(1, (l - opcoes.rotulo.lumFundo) / (opcoes.rotulo.lumBorda - opcoes.rotulo.lumFundo)));
    const p = y * W + x;
    if (a === 0) { d[i + 3] = 0; fundo[p] = 1; continue; }
    d[i + 3] = Math.round(a * 255);
    d[i] = Math.min(255, Math.round(d[i] / a));
    d[i + 1] = Math.min(255, Math.round(d[i + 1] / a));
    d[i + 2] = Math.min(255, Math.round(d[i + 2] / a));
  }
  // (2) Borda: pixel escuro vizinho do fundo ganha alfa pelo brilho, e a cor é "desescurecida" (sem halo escuro).
  for (let p = 0; p < W * H; p++) {
    const i = p * 4;
    if (fundo[p]) { d[i + 3] = 0; continue; }
    if (d[i + 3] === 0) continue;
    const x = p % W;
    const y = (p - x) / W;
    const junto = (x > 0 && fundo[p - 1]) || (x < W - 1 && fundo[p + 1]) || (y > 0 && fundo[p - W]) || (y < H - 1 && fundo[p + W]);
    if (!junto) continue;
    const l = lum(i);
    if (l >= opcoes.lumBorda) continue;
    const a = Math.max(0, Math.min(1, (l - opcoes.lumFundo) / (opcoes.lumBorda - opcoes.lumFundo)));
    d[i + 3] = Math.round(a * 255);
    if (a > 0) {
      d[i] = Math.min(255, Math.round(d[i] / a));
      d[i + 1] = Math.min(255, Math.round(d[i + 1] / a));
      d[i + 2] = Math.min(255, Math.round(d[i + 2] / a));
    }
  }
  gb.putImageData(dados, 0, 0);

  // (3) Caixa do desenho: menor retângulo com alfa > 8.
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (d[(y * W + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  const caixa = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };

  // (4) Cada tamanho: recorte (inteiro ou simplificado), encaixado com a margem, centralizado.
  const saida = {};
  const ocupacao = {};
  for (const s of tamanhos) {
    let r = caixa;
    if (simplificados.includes(s)) {
      r = { x: caixa.x + caixa.w * opcoes.recorte.x, y: caixa.y + caixa.h * opcoes.recorte.y, w: caixa.w * (1 - 2 * opcoes.recorte.x), h: caixa.h * (1 - opcoes.recorte.y) };
    }
    const area = s * (1 - 2 * opcoes.margem);
    const k = Math.min(area / r.w, area / r.h);
    const dw = r.w * k;
    const dh = r.h * k;
    const c = document.createElement('canvas');
    c.width = s;
    c.height = s;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.clearRect(0, 0, s, s);
    g.drawImage(base, r.x, r.y, r.w, r.h, (s - dw) / 2, (s - dh) / 2, dw, dh);
    saida[s] = c.toDataURL('image/png').split(',')[1];
    // Ocupação real do PNG gerado (caixa do alfa > 8 dentro do quadro).
    const q = g.getImageData(0, 0, s, s).data;
    let a0 = s, b0 = s, a1 = -1, b1 = -1;
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      if (q[(y * s + x) * 4 + 3] > 8) { if (x < a0) a0 = x; if (x > a1) a1 = x; if (y < b0) b0 = y; if (y > b1) b1 = y; }
    }
    ocupacao[s] = { larg: +(((a1 - a0 + 1) / s) * 100).toFixed(1), alt: +(((b1 - b0 + 1) / s) * 100).toFixed(1), simplificado: simplificados.includes(s) };
  }
  return { png: saida, ocupacao, caixa };
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 500, height: 500, webPreferences: { nodeIntegration: false, contextIsolation: false, sandbox: false } });
  await win.loadURL('data:text/html,<html><body></body></html>');
  const b64 = fs.readFileSync(FONTE).toString('base64');
  const opcoes = { lumFundo: LUM_FUNDO, lumBorda: LUM_BORDA, nearPreto: NEAR_PRETO, sementes: SEMENTES_PRETO, sombraCirculo: SOMBRA_CIRCULO, sombraMax: SOMBRA_MAX, sombraSaturacao: SOMBRA_SATURACAO, margem: MARGEM, recorte: RECORTE_SIMPLES, rotulo: ROTULO };
  const expr = `(${gerarIcones.toString()})(${JSON.stringify(b64)}, ${JSON.stringify(TAMANHOS)}, ${JSON.stringify(TAMANHOS_SIMPLIFICADOS)}, ${JSON.stringify(opcoes)})`;
  const r = await win.webContents.executeJavaScript(expr);
  const entradas = TAMANHOS.map((s) => ({ s, png: Buffer.from(r.png[s], 'base64') }));
  fs.mkdirSync(SAIDA, { recursive: true });
  fs.writeFileSync(path.join(SAIDA, 'pdfpc.ico'), montarIco(entradas));
  fs.writeFileSync(path.join(SAIDA, 'pdfpc-256.png'), entradas[entradas.length - 1].png);
  // Prévias por tamanho e resumo: gravados na pasta de conferência DENTRO do projeto (não na pasta temporária do Windows).
  fs.mkdirSync(PASTA_CONFERENCIA, { recursive: true });
  for (const e of entradas) fs.writeFileSync(path.join(PASTA_CONFERENCIA, `icone-${e.s}.png`), e.png);
  const linhas = TAMANHOS.map((s) => `${s}px: ocupa ${r.ocupacao[s].larg}% x ${r.ocupacao[s].alt}%${r.ocupacao[s].simplificado ? ' (recorte simplificado)' : ''}`);
  const resumo = `caixa do desenho na fonte: ${JSON.stringify(r.caixa)}\n` + linhas.join('\n') + `\nsaida=${SAIDA}`;
  fs.writeFileSync(path.join(PASTA_CONFERENCIA, 'resumo-ultima-geracao.txt'), resumo);
  console.log(resumo);
  app.quit();
});

app.on('window-all-closed', () => app.quit());
