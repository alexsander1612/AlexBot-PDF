// Robô: lê o estado das miniaturas no IndexedDB (banco 'pdfapp', tabelas documents e thumbs) sem alterar nada.
import { abrir } from './cdp.mjs';
const esp = ms => new Promise(r => setTimeout(r, ms));
const app = await abrir(undefined);
await esp(3500);
await app.js(`[...document.querySelectorAll('button')].find(b=>/Entendi/.test(b.innerText))?.click()`);
await esp(1500);
await app.js(`[...document.querySelectorAll('button,a')].find(b=>b.innerText.trim()==='Arquivos')?.click()`);
await esp(20000);
const r = await app.js(`new Promise((res, rej) => {
  const q = indexedDB.open('pdfapp');
  q.onerror = () => rej(String(q.error));
  q.onsuccess = () => {
    const db = q.result;
    const lerTudo = (nome) => new Promise((ok, no) => {
      const tx = db.transaction(nome, 'readonly');
      const r = tx.objectStore(nome).getAll();
      r.onsuccess = () => ok(r.result); r.onerror = () => no(String(r.error));
    });
    Promise.all([lerTudo('documents'), lerTudo('thumbs')]).then(([docs, thumbs]) => {
      const porId = new Map(thumbs.map(t => [t.id, t.url ? t.url.length : 0]));
      res(JSON.stringify(docs.map(d => ({ nome: d.name, bytes: d.sizeBytes, estado: d.thumbState ?? null, falta: !!d.missing, miniaturaChars: porId.get(d.id) ?? 0, uri: String(d.uri).slice(-40) })), null, 1));
    }, e => res('erro ' + e));
  };
})`);
console.log(r);
app.fechar();
