// Boas-vindas do AlexBot: regras de abertura e honestidade do conteúdo (o texto só promete o que o projeto cumpre).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as B from '../src/ui/apresentador/boasvindas.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}
const ler = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

await test('abre ao iniciar, salvo se desligada, se já está nela ou se o app abriu direto em um PDF', () => {
  assert.equal(B.deveAbrirBoasVindas(false, '/arquivos'), true);
  assert.equal(B.deveAbrirBoasVindas(false, '/'), true);
  assert.equal(B.deveAbrirBoasVindas(true, '/arquivos'), false);
  assert.equal(B.deveAbrirBoasVindas(false, '/ver/abc'), false);
  assert.equal(B.deveAbrirBoasVindas(false, '/boas-vindas'), false);
});

await test('preferência: padrão falso (abre) e só true desliga', () => {
  const fonte = ler('src/core/settings.ts');
  assert.match(fonte, /boasVindasOcultar: false/);
  assert.match(fonte, /boasVindasOcultar: v => v === true/);
});

await test('conteúdo: os três blocos existem, com texto em pt-BR sem prometer o que o app não faz', () => {
  for (const g of [B.CUIDADOS, B.GARANTIAS, B.SEUS_CUIDADOS]) {
    assert.ok(g.length >= 3);
    for (const t of g) { assert.ok(t.titulo.length > 3 && t.texto.length > 30); assert.ok(!/https?:\/\//.test(t.texto)); }
  }
  const tudo = [...B.CUIDADOS, ...B.GARANTIAS, ...B.SEUS_CUIDADOS].map(t => t.texto).join(' ');
  assert.ok(!/100% seguro|totalmente seguro|invulner|à prova de/i.test(tudo), 'sem promessa absoluta');
  assert.ok(/compartilh/i.test(tudo), 'diz o limite: ao compartilhar, a proteção não alcança');
});

await test('garantias conferem com o projeto: sem INTERNET, sem backup, sem BROWSABLE, AES-256', () => {
  const man = ler('android/app/src/main/AndroidManifest.xml');
  assert.match(man, /android\.permission\.INTERNET"\s+tools:node="remove"/);
  assert.match(man, /allowBackup="false"/);
  assert.ok(!man.includes('BROWSABLE'.concat('"/>')) || !/<category android:name="android.intent.category.BROWSABLE"/.test(man));
  for (const proibida of ['CAMERA', 'RECORD_AUDIO', 'READ_CONTACTS', 'ACCESS_FINE_LOCATION', 'READ_SMS']) assert.ok(!new RegExp(`<uses-permission android:name="android.permission.${proibida}"(?![^>]*tools:node="remove")`).test(man), proibida);
  assert.ok(B.GARANTIAS.some(t => /todos os arquivos/.test(t.texto)), 'diz com honestidade a permissão de arquivos');
  assert.ok(B.GARANTIAS.some(t => /AES-256/.test(t.texto)));
  assert.match(ler('src/tools/registry.ts'), /AES-256/);
});

await test('tela: rota, botão no menu superior do Início, interruptor e sem rede', () => {
  assert.match(ler('src/main.tsx'), /path="\/boas-vindas"/);
  assert.match(ler('src/main.tsx'), /<AbrirBoasVindas \/>/);
  assert.match(ler('src/pages/HomePage.tsx'), />Boas-vindas\n/);
  assert.match(ler('src/pages/SobrePagina.tsx'), /Boas-vindas e segurança/);
  assert.match(ler('src/pages/BoasVindasPagina.tsx'), /setOcultar\(false\)/);
  const tela = ler('src/pages/BoasVindasPagina.tsx');
  assert.ok(tela.includes('Switch') && tela.includes('boasVindasOcultar') && (tela.includes('<Apresentador') || tela.includes('<FalaAlexBot'))); // o balão com o AlexBot agora vem do componente FalaAlexBot, que usa o Apresentador por dentro
  assert.ok(!/https?:\/\//.test(tela.replace(/\/\*[\s\S]*?\*\//g, '')));
});

console.log(`\n${passed} passaram, ${failed} falharam.`);
if (failed) process.exit(1);
