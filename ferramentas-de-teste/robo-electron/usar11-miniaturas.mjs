// Robô: abre o app com 4 PDFs (tamanhos diferentes), vai em Arquivos e mede as miniaturas ao longo do tempo.
// Uso: PDFPC_TESTE_ESCOLHA="a.pdf|b.pdf|..." node usar11-miniaturas.mjs <rotulo>
import { abrir } from './cdp.mjs';
import { fileURLToPath } from 'node:url'; import { mkdirSync } from 'node:fs';
const sp = fileURLToPath(new URL('./saidas', import.meta.url)); mkdirSync(sp, { recursive: true });
const rotulo = process.argv[2] || 'run';
const app = await abrir(undefined);
const esp = ms => new Promise(r => setTimeout(r, ms));
const medir = () => app.js(`(() => {
  const imgs = [...document.querySelectorAll('img[src^="data:image"]')].length;
  const nomes = ['teste', '01-acentos', '10-varias', '12-escaneado'];
  const achados = nomes.map(n => n + ':' + (document.body.innerText.includes(n) ? 'lista' : '-'));
  const cargas = document.querySelectorAll('.animate-pulse').length;
  return JSON.stringify({ imgs, cargas, achados });
})()`);
await esp(3500);
await app.js(`[...document.querySelectorAll('button')].find(b=>/Entendi/.test(b.innerText))?.click()`);
await esp(1500);
await app.js(`[...document.querySelectorAll('button,a')].find(b=>b.innerText.trim()==='Arquivos')?.click()`);
await esp(1000);
// adiciona os arquivos escolhidos (botão de importar na barra da tela Arquivos; usa PDFPC_TESTE_ESCOLHA)
await app.cmd('Input.dispatchMouseEvent', { type: 'mousePressed', x: 1040, y: 28, button: 'left', clickCount: 1 });
await app.cmd('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 1040, y: 28, button: 'left', clickCount: 1 });
await esp(4000);
if (process.env.GRADE) { await app.cmd('Input.dispatchMouseEvent', { type: 'mousePressed', x: 880, y: 28, button: 'left', clickCount: 1 }); await app.cmd('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 880, y: 28, button: 'left', clickCount: 1 }); await esp(2000); }
await app.foto(`${sp}/mini-${rotulo}-0s.png`);
const t0 = Date.now();
for (const s of [5, 15, 30]) {
  while (Date.now() - t0 < s * 1000) await esp(500);
  console.log(`t=${s}s`, await medir());
}
await app.foto(`${sp}/mini-${rotulo}-30s.png`);
app.fechar();
