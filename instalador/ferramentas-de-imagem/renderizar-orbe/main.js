// Íris: gera a animação do orbe do instalador e a miniatura do assistente (o quadro 0 da mesma animação).
//
// O QUE FAZ: desenha, num canvas oculto do Electron, a medalha da barra lateral do PC (anel tracejado girando,
// satélite turquesa e núcleo dourado parado) em 150 posições de giro, e empilha os quadros numa tira BMP.
// COMO FAZ: a janela do Electron (sem mostrar) roda a função de desenho; o resultado volta em base64 para este
// processo, que monta o BMP de 24 bits (de baixo para cima, formato que o Inno aceita) e grava o arquivo.
//
// Uso (na raiz do projeto):
//   node_modules\electron\dist\electron.exe instalador\ferramentas-de-imagem\renderizar-orbe
//   (opcional) ... renderizar-orbe --saida <pasta>   (sem --saida, grava em instalador\assets)
//
// Grava 3 arquivos: orbe-quadros.bmp (tira de 150 quadros, 55 x 58), WizardSmallImage.bmp (quadro 0, 55 x 58)
// e WizardSmallImage@2x.bmp (quadro 0, 110 x 116). Local e sem rede.
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

// ---------- Caminhos (relativos a esta pasta; não há caminho da máquina) ----------
// instalador\ferramentas-de-imagem\renderizar-orbe\ -> sobe 3 níveis até a raiz do projeto.
const PROJETO = path.resolve(__dirname, '..', '..', '..');
const ASSETS_PADRAO = path.resolve(__dirname, '..', '..', 'assets');
const ARG_SAIDA = process.argv.indexOf('--saida');
const SAIDA = ARG_SAIDA >= 0 && process.argv[ARG_SAIDA + 1] ? path.resolve(process.argv[ARG_SAIDA + 1]) : ASSETS_PADRAO;

// ---------- Medidas (espelham a medalha do pc.css e o quadro do pdfpc.iss) ----------
const QUADROS = 150;        // quadros da tira. Com 60 ms por quadro (ORBE_INTERVALO no pdfpc.iss): 9 s por volta.
const LARG = 55;            // largura do quadro no instalador (px)
const ALT = 58;             // altura do quadro no instalador (px)
const FUNDO = '#2b2b2b';    // cor do cabeçalho do tema escuro do Inno (medida em captura real; o quadro é opaco de propósito)
const CAIXA_CSS = 28;       // tamanho da medalha no pc.css (.pc-medalha: 28 px)
const ESCALA = 52 / 28;     // a medalha de 28 px vira 52 px no quadro de 55 x 58 (o quadro é maior que a caixa)
const FOLGA_CSS = 5;        // o núcleo tem inset de 5 px dos dois lados (.pc-medalha::after)
const COR_ANEL = 'rgba(255,210,122,0.55)';  // --c-ouro-claro (255, 210, 122) a 55% (.pc-medalha::before)
const COR_SATELITE = '#3fd0c9';             // --c-fita (63, 208, 201)
// Núcleo: "circle at 32% 26%" do --g-medalha, paradas 0 / 42% / 82% / 100%.
const NUCLEO_CORES = [[0, '#fff3c4'], [0.42, '#e9b44c'], [0.82, '#8a5c12'], [1, '#2a1c06']];
const NUCLEO_FOCO = [0.32, 0.26];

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

// Roda dentro da janela (renderer). Função única e autocontida: é serializada e executada no Chromium.
// O QUE FAZ: pinta a tira inteira e as miniaturas 1x e 2x do quadro 0, e confere se a miniatura 1x é igual ao quadro 0.
// COMO FAZ: um canvas por saída; cada quadro recorta o próprio retângulo, pinta o fundo opaco e desenha as três peças
// girando com rotate(theta). A miniatura 2x usa setTransform(2) e as MESMAS medidas em unidades de 55 x 58.
function gerarOrbe(opcoes) {
  const { quadros, larg, alt, fundo, caixaCss, escala, folgaCss, corAnel, corSatelite, nucleoCores, nucleoFoco } = opcoes;

  // Desenha um quadro: `yq` é o topo do quadro dentro do canvas; `theta` é o ângulo do giro.
  function desenharQuadro(g, theta, yq, k, cx, cy) {
    const caixa = caixaCss * k;
    const raioAnel = caixa / 2 - 0.5 * k;      // anel tracejado a meio caminho da borda
    const dNucleo = (caixaCss - 2 * folgaCss) * k;
    const rNucleo = dNucleo / 2;
    g.save();
    g.beginPath();
    g.rect(0, yq, larg, alt);
    g.clip();                                   // não deixa o quadro vazar para o quadro vizinho da tira
    g.fillStyle = fundo;
    g.fillRect(0, yq, larg, alt);
    g.translate(cx, yq + cy);
    g.rotate(theta);
    // Anel tracejado: gira junto com o satélite.
    g.beginPath();
    g.arc(0, 0, raioAnel, 0, Math.PI * 2);
    g.setLineDash([1.5 * k, 1 * k]);
    g.lineWidth = 0.5 * k;
    g.strokeStyle = corAnel;
    g.stroke();
    g.setLineDash([]);
    // Satélite no topo do anel.
    g.beginPath();
    g.arc(0, -raioAnel, 1 * k + 0.6, 0, Math.PI * 2);
    g.fillStyle = corSatelite;
    g.fill();
    // Núcleo: desfaz a rotação para ficar parado (a luz do núcleo não gira).
    g.rotate(-theta);
    const x0 = -rNucleo + nucleoFoco[0] * dNucleo;
    const y0 = -rNucleo + nucleoFoco[1] * dNucleo;
    const grad = g.createRadialGradient(x0, y0, 0, x0, y0, 1.005 * dNucleo);   // +0,005 evita borda seca no raio
    for (const [parada, cor] of nucleoCores) grad.addColorStop(parada, cor);
    g.beginPath();
    g.arc(0, 0, rNucleo, 0, Math.PI * 2);
    g.fillStyle = grad;
    g.fill();
    g.restore();
  }

  // Canvas da tira: todos os quadros empilhados.
  const tira = document.createElement('canvas');
  tira.width = larg;
  tira.height = alt * quadros;
  const gt = tira.getContext('2d');
  gt.fillStyle = fundo;
  gt.fillRect(0, 0, larg, alt * quadros);
  const kTira = escala;
  for (let q = 0; q < quadros; q++) {
    desenharQuadro(gt, (q / quadros) * Math.PI * 2, q * alt, kTira, larg / 2, alt / 2);
  }
  const pxTira = gt.getImageData(0, 0, larg, alt * quadros).data;

  // Miniatura do quadro 0 em 1x e 2x (mesmo desenho, com a escala do canvas).
  function miniatura(s) {
    const c = document.createElement('canvas');
    c.width = larg * s;
    c.height = alt * s;
    const g = c.getContext('2d');
    g.setTransform(s, 0, 0, s, 0, 0);
    desenharQuadro(g, 0, 0, escala, larg / 2, alt / 2);
    return { w: c.width, h: c.height, rgba: g.getImageData(0, 0, c.width, c.height).data };
  }
  const mini1 = miniatura(1);
  const mini2 = miniatura(2);

  // Confere: o quadro 0 da tira contra a miniatura 1x. Conta quantos bytes diferem e qual o maior desvio.
  // (Diferença de 1 a 2 níveis em poucos bytes é arredondamento do antisserrilhado; não é quadro errado.)
  let difBytes = 0;
  let maiorDesvio = 0;
  for (let i = 0; i < mini1.rgba.length; i++) {
    const d = Math.abs(mini1.rgba[i] - pxTira[i]);
    if (d) difBytes++;
    if (d > maiorDesvio) maiorDesvio = d;
  }
  const igual = `bytes diferentes=${difBytes} maior desvio=${maiorDesvio} de 255`;

  const paraB64 = (arr) => {
    let bruto = '';
    for (let i = 0; i < arr.length; i += 8192) bruto += String.fromCharCode.apply(null, arr.subarray(i, i + 8192));
    return btoa(bruto);
  };
  return {
    tira: { w: larg, h: alt * quadros, rgba: paraB64(pxTira) },
    mini1: { w: mini1.w, h: mini1.h, rgba: paraB64(mini1.rgba) },
    mini2: { w: mini2.w, h: mini2.h, rgba: paraB64(mini2.rgba) },
    quadro0IgualMiniatura: igual,
  };
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 400,
    height: 400,
    webPreferences: { nodeIntegration: false, contextIsolation: false, sandbox: false },
  });
  await win.loadURL('data:text/html,<html><body></body></html>');
  const opcoes = {
    quadros: QUADROS, larg: LARG, alt: ALT, fundo: FUNDO, caixaCss: CAIXA_CSS, escala: ESCALA, folgaCss: FOLGA_CSS,
    corAnel: COR_ANEL, corSatelite: COR_SATELITE, nucleoCores: NUCLEO_CORES, nucleoFoco: NUCLEO_FOCO,
  };
  const r = await win.webContents.executeJavaScript(`(${gerarOrbe.toString()})(${JSON.stringify(opcoes)})`);
  fs.mkdirSync(SAIDA, { recursive: true });
  fs.writeFileSync(path.join(SAIDA, 'orbe-quadros.bmp'), bmp24(r.tira.w, r.tira.h, Buffer.from(r.tira.rgba, 'base64')));
  fs.writeFileSync(path.join(SAIDA, 'WizardSmallImage.bmp'), bmp24(r.mini1.w, r.mini1.h, Buffer.from(r.mini1.rgba, 'base64')));
  fs.writeFileSync(path.join(SAIDA, 'WizardSmallImage@2x.bmp'), bmp24(r.mini2.w, r.mini2.h, Buffer.from(r.mini2.rgba, 'base64')));
  const resumo = `quadros=${QUADROS} ${LARG}x${ALT} fundo=${FUNDO} quadro0=miniatura:${r.quadro0IgualMiniatura} saida=${SAIDA}`;
  fs.writeFileSync(path.join(app.getPath('temp'), 'pdfpc-orbe-ok.txt'), resumo);
  console.log(resumo);
  app.quit();
});

app.on('window-all-closed', () => app.quit());
