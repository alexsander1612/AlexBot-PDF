// Gera um PDF de teste (3 páginas, com texto e uma tabela) usando o pdf-lib do próprio projeto.
import { pathToFileURL, fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
// pdf-lib vem da base do app (caminho relativo a esta pasta, sem caminho fixo da máquina).
const base = fileURLToPath(new URL('../../base-android/node_modules/@cantoo/pdf-lib/cjs/index.js', import.meta.url));
const { PDFDocument, StandardFonts, rgb } = (await import(pathToFileURL(base).href)).default ?? await import(pathToFileURL(base).href);
const doc = await PDFDocument.create();
const fonte = await doc.embedFont(StandardFonts.Helvetica);
const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
for (let p = 1; p <= 3; p++) {
  const pg = doc.addPage([595, 842]);
  pg.drawText(`Relatório de teste - página ${p}`, { x: 50, y: 780, size: 20, font: negrito });
  pg.drawText('Este PDF foi gerado só para testar o PDF PC. Texto simples em português: ação, coração, não.', { x: 50, y: 750, size: 11, font: fonte });
  const linhas = [['Item', 'Quantidade', 'Preço'], ['Caneta', '10', '2,50'], ['Caderno', '4', '18,90'], ['Mochila', '1', '129,00']];
  linhas.forEach((l, i) => l.forEach((c, j) => pg.drawText(c, { x: 50 + j * 150, y: 700 - i * 24, size: 12, font: i === 0 ? negrito : fonte, color: rgb(0, 0, 0) })));
}
writeFileSync(new URL('./teste.pdf', import.meta.url), await doc.save());
console.log('teste.pdf criado');
