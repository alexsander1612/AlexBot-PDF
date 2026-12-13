// Robô: N TXT pelo fluxo "Outro formato em PDF" (um PDF por arquivo). Captura exceções e erros do console (CDP).
// Uso: N=<quantidade> PDFPC_TESTE_SALVAR=<pasta> PDFPC_TESTE_ESCOLHA='a.txt|b.txt' node usar13-txt.mjs <rotulo>
import { abrir } from './cdp.mjs';
import { fileURLToPath } from 'node:url'; import { mkdirSync } from 'node:fs';
const sp = fileURLToPath(new URL('./saidas', import.meta.url)); mkdirSync(sp, { recursive: true });
const rotulo = process.argv[2] || 'run';
const N = process.env.N || '2';
const esp = ms => new Promise(r => setTimeout(r, ms));
const app = await abrir(undefined);
await app.cmd('Runtime.enable'); await app.cmd('Log.enable');
const estado = () => app.js(`(() => {
  const t = document.body.innerText;
  return JSON.stringify({ conv: /convertendo/i.test(t), res: /RESULTADO/.test(t), titulo: /não concluído/i.test(t) ? 'NAO' : (/(^|\\s)concluído/i.test(t) ? 'SIM' : '-'), trecho: t.replace(/\\s+/g, ' ').slice(70, 150) });
})()`);
const clicar = re => app.js(`[...document.querySelectorAll('button,a')].find(b=>new RegExp('${re}').test(b.innerText))?.click()`);
await esp(3500);
await clicar('Entendi'); await esp(1500);
await clicar('Outro formato em PDF'); await esp(1500);
await clicar('Escolher arquivos'); await esp(1000);
await clicar('Escolha os arquivos'); await esp(4000);
const t0 = Date.now();
await clicar('^Converter ' + N + ' arquivos');
let ultimo = '', final = null;
while (Date.now() - t0 < 45000) {
  await esp(1000);
  const e = await estado();
  if (e !== ultimo) { console.log(`t=${((Date.now() - t0) / 1000).toFixed(1)}s`, e); ultimo = e; }
  const o = JSON.parse(e);
  if (o.res && !o.conv) { final = o; break; }
}
console.log('RESULTADO-FINAL', JSON.stringify(final));
for (const ev of app.eventos) {
  if (ev.method === 'Runtime.exceptionThrown') console.log('EXCECAO', JSON.stringify(ev.params.exceptionDetails).slice(0, 700));
  if (ev.method === 'Runtime.consoleAPICalled' && ev.params.type === 'error') console.log('CONSOLE-ERRO', JSON.stringify(ev.params.args.map(a => a.value ?? a.description)).slice(0, 700));
  if (ev.method === 'Log.entryAdded' && ev.params.entry.level === 'error') console.log('LOG-ERRO', ev.params.entry.text.slice(0, 300));
}
await app.foto(`${sp}/conv-${rotulo}-fim.png`);
console.log('FIM', ((Date.now() - t0) / 1000).toFixed(1) + 's');
app.fechar();
