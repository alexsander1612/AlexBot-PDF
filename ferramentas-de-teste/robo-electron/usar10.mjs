import { abrir } from './cdp.mjs';
import { fileURLToPath } from 'node:url'; import { mkdirSync } from 'node:fs';
const sp = fileURLToPath(new URL('./saidas', import.meta.url)); mkdirSync(sp, { recursive: true });
const app = await abrir(undefined);
const esp = ms => new Promise(r => setTimeout(r, ms));
await esp(3500);
await app.js(`[...document.querySelectorAll('button')].find(b=>/Entendi/.test(b.innerText))?.click()`); await esp(2000);
for (const [w,h] of [[960,600],[1920,1080]]) {
  await app.cmd('Emulation.setDeviceMetricsOverride', { width:w, height:h, deviceScaleFactor:1, mobile:false });
  await esp(1500);
  await app.foto(`${sp}/t-${w}.png`);
  console.log(w, 'overflowX:', await app.js('document.documentElement.scrollWidth > innerWidth'));
}
await app.cmd('Emulation.clearDeviceMetricsOverride', {});
app.fechar();
