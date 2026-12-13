// Íris: gera a imagem lateral do instalador (WizardImage, 164 x 314, e a versão @2x, 328 x 628).
//
// O QUE FAZ: desenha fundo escuro com hexágonos, brilho dourado, o AlexBot (do prototipo-desktop), uma faixa escura e o
// nome "PDF PC" na fonte Chakra Petch do projeto. A miniatura pequena do assistente NÃO sai daqui: vem do gerador do orbe
// (renderizar-orbe), que tem o mesmo quadro da animação.
// COMO FAZ: a janela oculta do Electron desenha num canvas e devolve os pixels em base64; este processo grava o BMP de
// 24 bits (o formato que o Inno aceita) em instalador\assets, e a prévia PNG numa pasta temporária de conferência.
//
// Uso (na raiz do projeto):
//   node_modules\electron\dist\electron.exe instalador\ferramentas-de-imagem\renderizar-instalador
//   (opcional) ... renderizar-instalador --saida <pasta>   (sem --saida, grava em instalador\assets)
// Local e sem rede: lê só arquivos do próprio projeto.
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

// ---------- Caminhos (relativos a esta pasta) ----------
const PROJETO = path.resolve(__dirname, '..', '..', '..');
const ASSETS_PADRAO = path.resolve(__dirname, '..', '..', 'assets');
const ARG_SAIDA = process.argv.indexOf('--saida');
const SAIDA = ARG_SAIDA >= 0 && process.argv[ARG_SAIDA + 1] ? path.resolve(process.argv[ARG_SAIDA + 1]) : ASSETS_PADRAO;
const WEBP = path.join(PROJETO, 'prototipo-desktop', 'img', 'alexbot.webp');
const FONTE = path.join(PROJETO, 'base-android', 'public', 'fonts', 'ChakraPetch-Bold.ttf');

// ---------- Medidas do desenho ----------
const LARG_BASE = 164;      // largura da imagem lateral do Inno (px, 1x)
const ALT_BASE = 314;       // altura da imagem lateral do Inno (px, 1x)
const FUNDO_TOPO = '#10141a';   // surface do tema escuro (topo do degradê)
const FUNDO_BASE = '#07090c';   // bg do tema escuro (base do degradê)
const OURO_CLARO = '#ffd27a';   // --c-ouro-claro (título)
const ACENTO = '#e9b44c';       // accent do tema (brilho e linha)
const HEX_LARG = 42;            // hexágonos: tamanho do azulejo (hexagonos.svg: 42 x 72,75)
const HEX_ALT = 72.75;
const HEX_TRACO = 'rgba(255,255,255,0.06)';   // traço branco a ~6%
const HEX_CAMINHO = 'M21 0l21 12.1v24.3L21 48.5 0 36.4V12.1zM21 72.75V48.5M0 36.4v36.35M42 36.4v36.35';

// BMP 24 bits, de baixo para cima (formato que o Inno aceita sem dúvida). Recebe RGBA de cima para baixo.
function bmp24(w, h, rgba) {
  const linha = Math.ceil((w * 3) / 4) * 4;
  const dados = Buffer.alloc(linha * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const o = (h - 1 - y) * linha + x * 3;
      dados[o] = rgba[i + 2];
      dados[o + 1] = rgba[i + 1];
      dados[o + 2] = rgba[i];
    }
  }
  const cab = Buffer.alloc(54);
  cab.write('BM', 0);
  cab.writeUInt32LE(54 + dados.length, 2);
  cab.writeUInt32LE(54, 10);
  cab.writeUInt32LE(40, 14);
  cab.writeInt32LE(w, 18);
  cab.writeInt32LE(h, 22);
  cab.writeUInt16LE(1, 26);
  cab.writeUInt16LE(24, 28);
  cab.writeUInt32LE(0, 30);
  cab.writeUInt32LE(dados.length, 34);
  cab.writeInt32LE(2835, 38);
  cab.writeInt32LE(2835, 42);
  return Buffer.concat([cab, dados]);
}

// Roda dentro da janela (renderer). Função autocontida: é serializada e executada no Chromium.
// O QUE FAZ: desenha a imagem lateral na escala `s` (1 ou 2) e devolve PNG e pixels.
// COMO FAZ: fundo em degradê, azulejo de hexágonos como padrão, brilho, AlexBot centralizado, faixa e textos.
async function gerar(s, fonteB64, webpB64, medidas) {
  const bin = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const font = new FontFace('ChakraPetchPC', bin(fonteB64));
  await font.load();
  document.fonts.add(font);
  const img = new Image();
  img.src = 'data:image/webp;base64,' + webpB64;
  await img.decode();

  const W = Math.round(medidas.larg * s);
  const H = Math.round(medidas.alt * s);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');

  // Fundo em degradê (do topo ao pé).
  const fundo = g.createLinearGradient(0, 0, 0, H);
  fundo.addColorStop(0, medidas.fundoTopo);
  fundo.addColorStop(1, medidas.fundoBase);
  g.fillStyle = fundo;
  g.fillRect(0, 0, W, H);

  // Hexágonos: um azulejo desenhado uma vez e repetido como padrão (barato em memória e em tempo).
  const tile = document.createElement('canvas');
  tile.width = Math.round(medidas.hexLarg * s);
  tile.height = Math.round(medidas.hexAlt * s);
  const tg = tile.getContext('2d');
  tg.scale(s, s);
  tg.strokeStyle = medidas.hexTraco;
  tg.lineWidth = 1;
  tg.stroke(new Path2D(medidas.hexCaminho));
  g.fillStyle = g.createPattern(tile, 'repeat');
  g.fillRect(0, 0, W, H);

  // Brilho dourado atrás do AlexBot (no terço de cima).
  const brilho = g.createRadialGradient(W / 2, H * 0.36, 0, W / 2, H * 0.36, W * 0.8);
  brilho.addColorStop(0, 'rgba(233,180,76,0.28)');
  brilho.addColorStop(1, 'rgba(233,180,76,0)');
  g.fillStyle = brilho;
  g.fillRect(0, 0, W, H);

  // AlexBot: 80% da largura, a partir de 10% da altura, com a proporção original da imagem.
  const iw = W * 0.8;
  const ih = iw * (img.naturalHeight / img.naturalWidth);
  g.drawImage(img, (W - iw) / 2, H * 0.1, iw, ih);

  // Faixa escura embaixo (de 66% da altura até o pé), para o texto ler bem.
  const faixa = g.createLinearGradient(0, H * 0.66, 0, H);
  faixa.addColorStop(0, 'rgba(7,9,12,0)');
  faixa.addColorStop(0.5, 'rgba(7,9,12,0.92)');
  faixa.addColorStop(1, 'rgba(7,9,12,1)');
  g.fillStyle = faixa;
  g.fillRect(0, H * 0.66, W, H * 0.34);

  // Nome "PDF PC" em ouro claro, com um filete dourado abaixo e a frase de privacidade em cinza.
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.fillStyle = medidas.ouroClaro;
  g.font = `${Math.round(24 * s)}px ChakraPetchPC`;
  g.fillText('PDF PC', W / 2, H * 0.875);
  g.fillStyle = 'rgba(233,180,76,0.6)';
  g.fillRect(W * 0.32, H * 0.9, W * 0.36, Math.max(1, s));
  g.fillStyle = '#a39c8c';
  g.font = `${Math.round(10.5 * s)}px sans-serif`;
  g.fillText('sem internet', W / 2, H * 0.95);

  const png = c.toDataURL('image/png').split(',')[1];
  const px = g.getImageData(0, 0, W, H).data;
  let bruto = '';
  for (let i = 0; i < px.length; i += 8192) {
    bruto += String.fromCharCode.apply(null, px.subarray(i, i + 8192));
  }
  return { w: W, h: H, png, rgba: btoa(bruto) };
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 400,
    height: 400,
    webPreferences: { nodeIntegration: false, contextIsolation: false, sandbox: false },
  });
  await win.loadURL('data:text/html,<html><body></body></html>');
  const fonteB64 = fs.readFileSync(FONTE).toString('base64');
  const webpB64 = fs.readFileSync(WEBP).toString('base64');
  const medidas = {
    larg: LARG_BASE, alt: ALT_BASE, fundoTopo: FUNDO_TOPO, fundoBase: FUNDO_BASE, ouroClaro: OURO_CLARO,
    hexLarg: HEX_LARG, hexAlt: HEX_ALT, hexTraco: HEX_TRACO, hexCaminho: HEX_CAMINHO,
  };
  fs.mkdirSync(SAIDA, { recursive: true });
  const pastaConferencia = path.join(app.getPath('temp'), 'pdfpc-imagens-conferencia');
  fs.mkdirSync(pastaConferencia, { recursive: true });
  const resumo = [];
  for (const [s, nome] of [[1, 'WizardImage'], [2, 'WizardImage@2x']]) {
    const expr = `(${gerar.toString()})(${s}, ${JSON.stringify(fonteB64)}, ${JSON.stringify(webpB64)}, ${JSON.stringify(medidas)})`;
    const r = await win.webContents.executeJavaScript(expr);
    fs.writeFileSync(path.join(SAIDA, nome + '.bmp'), bmp24(r.w, r.h, Buffer.from(r.rgba, 'base64')));
    fs.writeFileSync(path.join(pastaConferencia, nome + '.png'), Buffer.from(r.png, 'base64'));
    resumo.push(`${nome} ${r.w}x${r.h}`);
  }
  const texto = resumo.join('\n') + `\nsaida=${SAIDA}`;
  fs.writeFileSync(path.join(app.getPath('temp'), 'renderizar-instalador-ok.txt'), texto);
  console.log(texto);
  app.quit();
});

app.on('window-all-closed', () => app.quit());
