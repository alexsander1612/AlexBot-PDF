// Robô: 2 TXT, "Outro formato em PDF", um PDF por arquivo. Simula janela sem quadros (rAF desligado) o timer de 700 ms da
// tela Convertendo e as chamadas de requestAnimationFrame, e acompanha até o resultado ou 45 s.
// Uso: PDFPC_TESTE_SALVAR=<pasta> PDFPC_TESTE_ESCOLHA='a.txt|b.txt' node usar13-txt.mjs <rotulo>
import { abrir } from './cdp.mjs';
import { fileURLToPath } from 'node:url'; import { mkdirSync } from 'node:fs';
const sp = fileURLToPath(new URL('./saidas', import.meta.url)); mkdirSync(sp, { recursive: true });
const rotulo = process.argv[2] || 'run';
const esp = ms => new Promise(r => setTimeout(r, ms));
const app = await abrir(undefined);
const espiar = `(() => {
  window.__ev = []; window.__raf = 0;
  const st = window.setTimeout.bind(window), ct = window.clearTimeout.bind(window);
  window.setTimeout = (fn, ms, ...a) => {
    if (ms === 700) { const id = st(() => { window.__ev.push('disparou700 ' + Math.round(performance.now())); fn(...a); }, ms); window.__ev.push('armou700 ' + Math.round(performance.now())); return id; }
    return st(fn, ms, ...a);
  };
  window.clearTimeout = (id) => { window.__ev.push('limpou ' + Math.round(performance.now())); return ct(id); };
  window.requestAnimationFrame = () => { window.__raf++; return 1; };

  return 'ok';
})()`;
const estado = () => app.js(`(() => {
  const t = document.body.innerText;
  return JSON.stringify({ conv: /convertendo/i.test(t), pct: (t.match(/(\\d{1,3})%/) || [])[1] ?? '-', res: /resultado/i.test(t), trecho: t.replace(/\\s+/g, ' ').slice(70, 130) });
})()`);
const clicar = re => app.js(`[...document.querySelectorAll('button,a')].find(b=>new RegExp('${re}').test(b.innerText))?.click()`);
await esp(3500);
await clicar('Entendi'); await esp(1500);
await clicar('Outro formato em PDF'); await esp(1500);
await clicar('Escolher arquivos'); await esp(1000);
await clicar('Escolha os arquivos'); await esp(4000);
console.log('espia:', await app.js(espiar));
const t0 = Date.now();
await clicar('^Converter 2 arquivos');
let ultimo = '';
while (Date.now() - t0 < 45000) {
  await esp(1000);
  const e = await estado();
  if (e !== ultimo) { console.log(`t=${((Date.now() - t0) / 1000).toFixed(1)}s`, e); ultimo = e; }
  if (/"res":true/.test(e) && !/"conv":true/.test(e)) break;
}
console.log('eventos:', JSON.stringify(await app.js('window.__ev')), 'rAF chamadas:', await app.js('window.__raf'));
await app.foto(`${sp}/conv-${rotulo}-fim.png`);
console.log('FIM', ((Date.now() - t0) / 1000).toFixed(1) + 's');
app.fechar();
