// tests/lia-miniaturas.test.ts : miniaturas com estado certo (Lia, 12/12/2026).
// Arquivo escolhido que sumiu da memória (o app reiniciou) não pode ficar como "falhou" para sempre nem fingir que
// carrega: o motor responde 'indisponivel' (a tela mostra "Arquivo não encontrado") e não grava 'falhou'.
// Roda com: node tests/lia-miniaturas.test.ts
import assert from 'node:assert/strict';
import { createThumbEngine, THUMB_WIDTH, type ThumbDeps } from '../src/core/pdf/thumbQueue.ts';
import { fromResult } from '../src/pages/docs/logic.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { failed++; console.log(`  FALHOU ${name}\n    ${(e as Error).message}`); }
}

interface Doc { id: string; uri: string; missing?: boolean; thumbState?: string; sizeBytes?: number }
function fake(docs: Doc[], leitura: () => Promise<Uint8Array>) {
  const estado = new Map<string, { thumbState?: string; thumbDataUrl?: string }>();
  const gravacoes: Array<{ id: string; patch: Record<string, unknown> }> = [];
  const deps: ThumbDeps = {
    getDoc: async id => { const d = docs.find(x => x.id === id); return d && { ...d, thumbState: estado.get(id)?.thumbState ?? d.thumbState }; },
    update: async (id, patch) => {
      gravacoes.push({ id, patch });
      estado.set(id, { ...estado.get(id), ...patch } as { thumbState?: string });
    },
    interrupted: async () => [],
    enabled: async () => true,
    readBytes: leitura,
    render: async () => ['data:image/jpeg;base64,AAAA'],
    breaker: { read: () => null, write: () => undefined },
  };
  return { deps, gravacoes };
}

const semMemoria = async () => { const e = new Error('O arquivo escolhido não está mais disponível. Escolha de novo.'); e.name = 'NaoDisponivel'; throw e; };

console.log('miniaturas com estado certo (Lia)');

await test('arquivo marcado como ausente: indisponivel, sem ler e sem gravar falhou', async () => {
  let leu = false;
  const f = fake([{ id: 'a', uri: 'mem:teste.pdf:4009:1', missing: true }], async () => { leu = true; return new Uint8Array(1); });
  const r = await createThumbEngine(f.deps).pedirMiniatura('a');
  assert.deepEqual(r, { tipo: 'indisponivel' });
  assert.equal(leu, false, 'não tenta ler arquivo que não está disponível');
  assert.equal(f.gravacoes.filter(g => g.patch.thumbState === 'falhou').length, 0, 'não fica "falhou" para sempre');
});

await test('leitura que acusa "não está mais disponível": indisponivel e a marca volta a vazia (tenta de novo no futuro)', async () => {
  const f = fake([{ id: 'b', uri: 'mem:teste.pdf:4009:2' }], semMemoria);
  const r = await createThumbEngine(f.deps).pedirMiniatura('b');
  assert.deepEqual(r, { tipo: 'indisponivel' });
  assert.equal(f.gravacoes.some(g => g.patch.thumbState === 'falhou'), false);
  assert.equal(f.gravacoes.at(-1)?.patch.thumbState, undefined, 'a última gravação limpa o estado');
});

await test('prévia (sem o tipo indisponivel) recebe falhou', async () => {
  const f = fake([{ id: 'c', uri: 'mem:teste.pdf:4009:3', missing: true }], semMemoria);
  const r = await createThumbEngine(f.deps).previaPaginas('c');
  assert.deepEqual(r, { tipo: 'falhou' });
});

await test('falha de leitura comum continua sendo falhou gravado (sem regressão)', async () => {
  const f = fake([{ id: 'd', uri: '/storage/x.pdf' }], async () => { throw new Error('Erro 500 ao abrir o arquivo.'); });
  const r = await createThumbEngine(f.deps).pedirMiniatura('d');
  assert.deepEqual(r, { tipo: 'falhou' });
  assert.equal(f.gravacoes.at(-1)?.patch.thumbState, 'falhou');
});

await test('a tela mostra "não encontrado" para indisponivel (fromResult)', () => {
  assert.deepEqual(fromResult({ tipo: 'indisponivel' }), { view: 'nao-encontrado' });
  assert.deepEqual(fromResult({ tipo: 'falhou' }), { view: 'falhou' });
});

await test('miniatura nova sai em 320 px (nítida na grade de 148 px em tela 2x)', () => {
  assert.equal(THUMB_WIDTH, 320);
});

console.log(`\n${passed} passaram, ${failed} falharam`);
if (failed) process.exitCode = 1;
