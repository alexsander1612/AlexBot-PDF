// tests/lia-fontes-app.test.ts : achado A9 (Lia, 12/12/2026). No Electron a página é file:; a regra de fontes
// precisa deixar passar SÓ as fontes empacotadas (lista fixa) e continuar recusando o resto.
// Roda com: node tests/lia-fontes-app.test.ts. Sem rede e sem disco: só URLs e listas.
import assert from 'node:assert/strict';
import { urlDeFonteAceita } from '../src/core/fontes-app.ts';
import { EMBED_FILES } from '../src/core/edit/fonts.ts';
import { FONTES_CARLITO as CARLITO } from '../src/core/fontes-app.ts';

let passed = 0, failed = 0;
function test(name: string, fn: () => void) {
  try { fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

const APP = 'file:///C:/Programas/PDF%20PC/base-android/dist/';
const AQUI = (nome: string) => new URL(`fonts/${nome}`, APP);

test('file: da pasta do app, fonte empacotada da edição: aceito', () => {
  assert.equal(urlDeFonteAceita(AQUI('NotoSans-Regular.ttf'), 'NotoSans-Regular.ttf', EMBED_FILES), true);
  assert.equal(urlDeFonteAceita(AQUI('Literata-VF.ttf'), 'Literata-VF.ttf', EMBED_FILES), true);
});

test('file: da pasta do app, fonte empacotada da conversão (Carlito): aceito', () => {
  for (const nome of CARLITO) assert.equal(urlDeFonteAceita(AQUI(nome), nome, CARLITO), true, nome);
});

test('file: com nome fora da lista fixa (win.ini, outra fonte): recusado', () => {
  assert.equal(urlDeFonteAceita(AQUI('win.ini'), 'win.ini', EMBED_FILES), false);
  assert.equal(urlDeFonteAceita(AQUI('Carlito-Regular.ttf'), 'Carlito-Regular.ttf', EMBED_FILES), false);
  assert.equal(urlDeFonteAceita(AQUI('NotoSans-Regular.ttf'), 'NotoSans-Regular.ttf', CARLITO), false);
});

test('file: com host (servidor de rede, UNC): recusado', () => {
  const u = new URL('file://servidor/compartilhado/dist/fonts/NotoSans-Regular.ttf');
  assert.equal(urlDeFonteAceita(u, 'NotoSans-Regular.ttf', EMBED_FILES), false);
});

test('file: com busca ou fragmento: recusado', () => {
  const com = new URL('fonts/NotoSans-Regular.ttf?x=1', APP);
  const frag = new URL('fonts/NotoSans-Regular.ttf#y', APP);
  assert.equal(urlDeFonteAceita(com, 'NotoSans-Regular.ttf', EMBED_FILES), false);
  assert.equal(urlDeFonteAceita(frag, 'NotoSans-Regular.ttf', EMBED_FILES), false);
});

test('caminho que não termina em /fonts/<nome>: recusado (ex.: nome correto fora da pasta fonts)', () => {
  const fora = new URL('file:///C:/Programas/PDF%20PC/base-android/dist/NotoSans-Regular.ttf');
  assert.equal(urlDeFonteAceita(fora, 'NotoSans-Regular.ttf', EMBED_FILES), false);
});

test('sequência % inválida no caminho: recusado sem lançar', () => {
  const ruim = new URL('file:///C:/Programas/%E0%A4%A/fonts/NotoSans-Regular.ttf');
  assert.equal(urlDeFonteAceita(ruim, 'NotoSans-Regular.ttf', EMBED_FILES), false);
});

test('http, https e capacitor continuam aceitos (regra antiga preservada)', () => {
  for (const base of ['https://app.exemplo/', 'http://localhost/', 'capacitor://localhost/']) {
    assert.equal(urlDeFonteAceita(new URL('fonts/NotoSans-Regular.ttf', base), 'NotoSans-Regular.ttf', EMBED_FILES), true, base);
  }
});

test('outros esquemas (ws:, blob:, data:) continuam recusados', () => {
  for (const u of ['ws://localhost/fonts/NotoSans-Regular.ttf', 'blob:file:///x/fonts/NotoSans-Regular.ttf', 'data:text/plain,fonts/NotoSans-Regular.ttf']) {
    assert.equal(urlDeFonteAceita(new URL(u), 'NotoSans-Regular.ttf', EMBED_FILES), false, u);
  }
});

console.log(`\nlia-fontes-app: ${passed} passaram, ${failed} falharam`);
if (failed) process.exit(1);
