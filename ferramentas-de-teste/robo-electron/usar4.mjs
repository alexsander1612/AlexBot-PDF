import { abrir } from './cdp.mjs';
import { fileURLToPath } from 'node:url'; import { mkdirSync } from 'node:fs';
const sp = fileURLToPath(new URL('./saidas', import.meta.url)); mkdirSync(sp, { recursive: true });
const app = await abrir(undefined);
const esp = ms => new Promise(r => setTimeout(r, ms));
await esp(3500);
await app.cmd('Page.enable'); await app.cmd('DOM.enable');
await app.cmd('Page.setInterceptFileChooserDialog', { enabled: true });
await app.js(`[...document.querySelectorAll('button')].find(b=>/Entendi/.test(b.innerText))?.click()`);
await esp(2000);
await app.js(`[...document.querySelectorAll('button')].find(b=>/PDF em outro formato/.test(b.innerText))?.click()`);
await esp(2000);
await app.js(`[...document.querySelectorAll('button')].find(b=>/Escolher do aparelho/.test(b.innerText))?.click()`);
await esp(1500);
const ev = app.eventos.find(e => e.method === 'Page.fileChooserOpened');
console.log('seletor de arquivo abriu:', !!ev);
if (ev) {
  await app.cmd('DOM.setFileInputFiles', { files: [sp.replace(/\//g, '\\') + '\\teste.pdf'], backendNodeId: ev.params.backendNodeId });
  await esp(4000);
}
console.log('hash:', await app.js('location.hash'));
console.log('texto:', (await app.js('document.body.innerText')).slice(0, 600).replace(/\n+/g, ' | '));
console.log('controles:', await app.js(`[...document.querySelectorAll('button,a,input,select')].slice(0,30).map(e=>e.tagName+':'+((e.innerText||e.getAttribute('aria-label')||e.type||'').trim().slice(0,26))).join(' | ')`));
await app.foto(`${sp}/tela4.png`);
app.fechar();
