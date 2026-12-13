import { abrir } from './cdp.mjs';
import { mkdirSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url'; import { mkdirSync } from 'node:fs';
const sp = fileURLToPath(new URL('./saidas', import.meta.url)); mkdirSync(sp, { recursive: true });
const saida = sp + '/saida3'; mkdirSync(saida, { recursive: true });
const formato = process.argv[2] || 'XLSX';
const app = await abrir(undefined);
const esp = ms => new Promise(r => setTimeout(r, ms));
await esp(3500);
await app.cmd('Page.enable'); await app.cmd('DOM.enable');
await app.cmd('Page.setInterceptFileChooserDialog', { enabled: true });
await app.cmd('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: saida.replace(/\//g, '\\') });
const clicar = (re) => app.js(`[...document.querySelectorAll('button')].find(b=>/${re}/.test(b.innerText))?.click()`);
await clicar('Entendi'); await esp(1800);
await clicar('PDF em outro formato'); await esp(1800);
await clicar('Escolher do PC'); await esp(1200);
const ev = app.eventos.find(e => e.method === 'Page.fileChooserOpened');
await app.cmd('DOM.setFileInputFiles', { files: [sp.replace(/\//g, '\\') + '\\teste.pdf'], backendNodeId: ev.params.backendNodeId });
await esp(3500);
await app.js(`[...document.querySelectorAll('button')].find(b=>b.innerText.trim().startsWith('${formato}'))?.click()`);
await esp(2500);
console.log('hash:', await app.js('location.hash'));
console.log('texto:', (await app.js('document.body.innerText')).slice(0, 700).replace(/\n+/g, ' | '));
console.log('controles:', await app.js(`[...document.querySelectorAll('button,a,input,select')].slice(0,30).map(e=>e.tagName+':'+((e.innerText||e.getAttribute('aria-label')||e.type||'').trim().replace(/\\n/g,' ').slice(0,28))).join(' | ')`));
await app.foto(`${sp}/tela5.png`);
app.fechar();


